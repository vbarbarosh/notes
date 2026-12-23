// Global upload queue + floating progress panel. Any page or component calls
// do_upload_file(note_uid, file) and gets the file as the note lists it; the
// panel shows itself while uploads run.

const uploads = Vue.reactive({rows: [], count: 0}); // `count` is with those that wait
const uploads_waiting = [];
let uploads_uid_seq = 0;

const UPLOADS_AT_ONCE = 4; // a browser opens six connections to a server: a save finds one free
const UPLOADS_NAMED = 20; // how many a message names
// A larger file goes in chunks of this size. A request is cut after five minutes, by the server and
// by a proxy: four of them at once need a line of 0.6 Mbit/s.
const CHUNK_SIZE = 5*1024*1024;

// `item` is a file, or the entry of a dropped one, which is read when its turn comes.
async function do_upload_file(note_uid, item)
{
    const name = item.name || String(item.fullPath || '').split('/').filter(Boolean).pop() || 'file';
    const row = Vue.reactive({uid: ++uploads_uid_seq, name, progress: 0});
    await upload_begin(row);
    try {
        const file = await read_upload(item);
        if (file.size > CHUNK_SIZE) {
            return await do_upload_file_chunked(note_uid, file, row);
        }
        return await api_notes_upload_file({
            note_uid,
            file,
            onProgress: function (event) {
                if (event.total) {
                    row.progress = Math.round(event.loaded/event.total*100);
                }
            },
        });
    }
    finally {
        upload_end(row);
    }
}

async function do_upload_file_chunked(note_uid, file, row)
{
    const total_chunks = Math.ceil(file.size/CHUNK_SIZE);
    const filename = file.fullPath || file.name || 'file'; // with its folders, as a smaller file

    const {upload_id} = await api_files_upload_start({filename, total_chunks, total_size: file.size});

    try {
        for (let i = 0; i < total_chunks; i++) {
            const start = i*CHUNK_SIZE;
            const chunk = file.slice(start, start + CHUNK_SIZE);
            await check_blob_end(chunk).catch(e => Promise.reject(upload_unreadable_error(e)));
            await api_files_upload_chunk({
                upload_id,
                chunk_index: i,
                chunk,
                onProgress: function (event) {
                    if (event.total) {
                        row.progress = Math.round((i + event.loaded/event.total)/total_chunks*100);
                    }
                },
            });
        }
        return await api_files_upload_assemble({upload_id, note_uid});
    }
    catch (error) {
        // Another try begins anew. Where the server is out of reach, it removes the chunks a day later.
        api_files_upload_remove(upload_id).catch(e => console.warn('Not removed:', e));
        throw error;
    }
}

// Waits till fewer than UPLOADS_AT_ONCE are on their way. Fails when it is stopped before.
async function upload_begin(row)
{
    ++uploads.count;
    if (uploads.rows.length < UPLOADS_AT_ONCE) {
        uploads.rows.push(row);
        return;
    }
    await new Promise((resolve, reject) => uploads_waiting.push({row, resolve, reject}));
}

function upload_end(row)
{
    --uploads.count;
    const index = uploads.rows.indexOf(row);
    const next = uploads_waiting.shift();
    if (!next) {
        uploads.rows.splice(index, 1);
        return;
    }
    uploads.rows.splice(index, 1, next.row); // in the same place: no other row moves
    next.resolve();
}

// Those on their way go on, there are few of them.
function uploads_stop()
{
    const stopped = uploads_waiting.splice(0);
    uploads.count -= stopped.length;
    for (const {reject} of stopped) {
        reject(new Error('Stopped'));
    }
}

async function read_upload(item)
{
    try {
        const file = await read_file(item);
        await (file.size ? check_blob_end(file) : file.arrayBuffer()); // a part of an empty one is never read
        return file;
    }
    catch (error) {
        throw upload_unreadable_error(error);
    }
}

// What the browser cannot read to its end is not sent: a file that is locked, or that another program
// has cut or deleted since it was chosen. Its upload would never end in Safari and Firefox, and fail
// in Chrome as if the server were at fault.
async function check_blob_end(blob)
{
    const end = await blob.slice(-1).arrayBuffer();
    if (!end.byteLength) {
        throw new Error('The end is missing'); // Firefox says so, the others throw by themselves
    }
}

function upload_unreadable_error(cause)
{
    return Object.assign(new Error('The browser could not read it', {cause}), {is_unreadable: true});
}

// Uploads every file it can of `items`, those in folders too, and calls `refresh` for them.
// What failed is told in one message, where it can be tried again.
async function do_upload_files(note_uid, items, refresh)
{
    const key = `upload:${++uploads_uid_seq}`;
    const {files, unread} = await read_folders(items);
    const count = files.length + unread.length;
    if (!count) {
        failures_add({key, title: `Not uploaded: ${upload_names(items)}`, error: new Error('The folder is empty')});
        return;
    }
    const failed = unread.map(v => ({item: v, error: upload_unreadable_error()}));
    await Promise.all(files.map(v => do_upload_file(note_uid, v).catch(e => failed.push({item: v, error: e}))));
    const is_any_stored = failed.length < count;
    if (is_any_stored) {
        await refresh();
    }
    if (failed.length) {
        const failed_items = failed.map(v => v.item);
        const summary = is_any_stored ? `, ${failed.length} of ${count} files` : '';
        failures_add({
            key,
            title: `Not uploaded${summary}: ${upload_names(failed_items)}`,
            error: failed[0].error,
            retry: () => do_upload_files(note_uid, failed_items, refresh),
        });
    }
}

function upload_names(items)
{
    const names = items.slice(0, UPLOADS_NAMED).map(v => v.name).join(', ');
    return (items.length > UPLOADS_NAMED) ? `${names} and ${items.length - UPLOADS_NAMED} more` : names;
}

app.component('uploads-panel', {
    template: `
        <div v-if="uploads.count" class="upload-progress-panel">
            <div class="upload-progress-title">
                <div>Uploading {{ uploads.count }} file{{ uploads.count !== 1 ? 's' : '' }}</div>
                <button v-if="uploads.count > uploads.rows.length" v-on:click="click_stop" type="button">Stop</button>
            </div>
            <div v-for="row in uploads.rows" v-bind:key="row.uid" class="upload-progress-item">
                <div class="upload-progress-name" v-bind:title="row.name">{{ row.name }}</div>
                <div class="upload-progress-bar-wrap">
                    <div class="upload-progress-bar" v-bind:style="{width: row.progress + '%'}"></div>
                </div>
                <div class="upload-progress-pct">{{ row.progress }}%</div>
            </div>
        </div>
    `,
    data: function () {
        return {uploads};
    },
    computed: {
        is_busy: function () {
            return this.uploads.count > 0;
        },
    },
    watch: {
        // What is not sent yet goes with the page: the browser asks before it leaves.
        is_busy: function (is_busy) {
            if (is_busy) {
                window.addEventListener('beforeunload', this.beforeunload_window);
            }
            else {
                window.removeEventListener('beforeunload', this.beforeunload_window);
            }
        },
    },
    methods: {
        beforeunload_window: function (event) {
            event.preventDefault();
            // Safari and older Chrome ask only for this one.
            event.returnValue = '';
        },
        click_stop: function () {
            uploads_stop();
        },
    },
});

css`
    /* Its place, clear of the players, is in theme.css. */
    .upload-progress-panel {
        anchor-name: --uploads-panel;
        background: var(--color-surface-raised);
        border: 1px solid var(--color-line);
        border-radius: 10px;
        padding: 12px 16px;
        box-sizing: border-box;
        width: min(340px, calc(100vw - 36px));
        box-shadow: 0 4px 16px var(--color-shadow-menu);
        z-index: 1000;
    }
    .upload-progress-title { display: flex; justify-content: space-between; align-items: center; min-height: 26px; margin-bottom: 8px; font-weight: 600; font-size: 13px; color: var(--color-text-2); }
    .upload-progress-title button { font-size: 13px; }
    .upload-progress-item { display: flex; align-items: center; gap: 8px; margin-bottom: 5px; }
    .upload-progress-item:last-child { margin-bottom: 0; }
    .upload-progress-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
    .upload-progress-bar-wrap { width: 90px; height: 5px; background: var(--color-track); border-radius: 3px; flex-shrink: 0; }
    .upload-progress-bar { height: 100%; background: #2486fd; border-radius: 3px; transition: width 0.1s linear; }
    .upload-progress-pct { width: 34px; text-align: right; font-size: 12px; color: var(--color-text-2); flex-shrink: 0; }
`;
