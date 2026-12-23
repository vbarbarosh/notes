const NOTE_CHANGE_TIMEOUT_MS = 30000; // one without an answer would hold up all after it
const NOTE_CHANGE_SLOWEST_BYTES_PER_MS = 10; // on a slow line a long text gets more time
const NOTE_KEEPALIVE_MAX_BYTES = 60000; // browsers send 64 KB at most for a page that is gone, all requests together
const JOB_CHANGE_TIMEOUT_MS = 30000; // then it is told that the server did not answer

// uid of a note → its last change, while that waits for its turn.
const waiting_note_changes = new Map();
// The uid a new note has on the page → promise of the one the server gives it. What is sent for
// the note under the first waits for the second.
const new_note_uids = new Map();
let note_keepalive_bytes = 0; // on their way now

// A page that is hidden may be closed next, or be ended by the phone, and never come to its
// next turn: a text that waits is sent now, and again when its turn comes.
document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
        note_changes_send_last(Array.from(waiting_note_changes.values()).filter(v => v.data));
    }
});

// Nothing is sent after that: a page brought back by the Back button is older than what the
// pages after it have saved.
window.addEventListener('pagehide', function () {
    note_changes_send_last(Array.from(waiting_note_changes.values()));
    waiting_note_changes.clear();
});

async function api_notes_list(filters)
{
    return http_get_json(urlmod('/api/v1/notes', filters));
}

async function api_notes_fetch(note_uid)
{
    return http_get_json(api_note_url(note_uid));
}

async function api_notes_create({body})
{
    return http_post_json('/api/v1/notes', {body});
}

async function api_notes_remove({note_uid})
{
    await api_notes_change({note_uid, method: 'DELETE'})
        .catch(e => throw_unless_gone(e, api_notes_list, v => v.uid === note_uid));
}

async function api_notes_update({note_uid, body})
{
    return api_notes_change({note_uid, method: 'PATCH', data: {body}});
}

// The changes of a note go to the server one after another: of two sent at once either may be
// the first to get there.
function api_notes_change(change)
{
    const {note_uid} = change;
    waiting_note_changes.set(note_uid, change);
    return in_turn(`note:${note_uid}`, async function () {
        if (!waiting_note_changes.has(note_uid)) {
            return; // the page was closed meanwhile
        }
        if (waiting_note_changes.get(note_uid) === change) {
            waiting_note_changes.delete(note_uid);
        }
        await note_change_send(change);
    });
}

// It goes on when the page is gone. Past the cache: there Chrome holds up a request behind
// another one to the same address, and drops it with the page.
async function note_change_send({note_uid, method, data})
{
    const url = api_note_url(note_uid);
    const bytes = data ? new Blob([JSON.stringify(data)]).size : 0;
    const timeout = NOTE_CHANGE_TIMEOUT_MS + bytes/NOTE_CHANGE_SLOWEST_BYTES_PER_MS;
    const keepalive = (note_keepalive_bytes + bytes <= NOTE_KEEPALIVE_MAX_BYTES);
    const keepalive_bytes = keepalive ? bytes : 0;
    note_keepalive_bytes += keepalive_bytes;
    try {
        await http_data(axios({method, url, data, timeout, adapter: 'fetch', fetchOptions: {cache: 'no-store', keepalive}}));
    }
    finally {
        note_keepalive_bytes -= keepalive_bytes;
    }
}

function note_changes_send_last(changes)
{
    for (const change of changes) {
        note_change_send(change).catch(e => console.warn('Not saved:', e));
    }
}

async function api_notes_upload_file({note_uid, file, onProgress})
{
    const items = [];

    items.push({name: 'file', body: file, options: file.fullPath});
    return http_post_multipart(`${api_note_url(await server_note_uid(note_uid))}/files`, items, {
        onUploadProgress: onProgress,
    });
}

async function api_notes_files_list({note_uid, q, mime, limit, offset})
{
    return http_get_json(urlmod(`${api_note_url(note_uid)}/files`, {q, mime, limit, offset}));
}

async function api_notes_put_file({note_uid, path, file, onProgress, timeout})
{
    const items = [{name: 'file', body: file}];
    return http_put_multipart(api_note_file_url(note_uid, path), items, {
        onUploadProgress: onProgress,
        timeout,
    });
}

async function api_notes_move_file({note_uid, path, destination, timeout})
{
    return http_patch_json(api_note_file_url(note_uid, path), {path: destination}, {timeout});
}

async function api_files_upload_start({filename, total_chunks, total_size})
{
    return http_post_json('/api/v1/files/upload/start', {filename, total_chunks, total_size});
}

async function api_files_upload_chunk({upload_id, chunk_index, chunk, onProgress})
{
    const items = [{name: 'chunk', body: chunk}];
    return http_post_multipart(`/api/v1/files/upload/${upload_id}/chunk/${chunk_index}`, items, {
        onUploadProgress: onProgress,
    });
}

async function api_files_upload_assemble({upload_id, note_uid, overwrite})
{
    return http_post_json(`/api/v1/files/upload/${upload_id}/assemble`, {note_uid: await server_note_uid(note_uid), overwrite});
}

async function api_files_upload_remove(upload_id)
{
    await http_delete(`/api/v1/files/upload/${upload_id}`);
}

async function api_notes_remove_file({note_uid, filename})
{
    await http_delete(api_note_file_url(note_uid, filename))
        .catch(e => throw_unless_gone(e, api_notes_list, v => (v.uid === note_uid) && v.files.some(vv => vv.path === filename)));
}

// What is gone already is deleted, as was asked: another device was the first, or the answer to
// an earlier try was lost. The list tells: a proxy that does not find the server says 404 too.
async function throw_unless_gone(error, load_list, is_it)
{
    if (error.response?.status !== 404) {
        throw error;
    }
    const is_there = await load_list().then(v => v.items.some(is_it), () => true);
    if (is_there) {
        throw error;
    }
}

async function server_note_uid(note_uid)
{
    return new_note_uids.get(note_uid) ?? note_uid;
}

// The uid of a note may be the whole name of its folder, with any characters in it.
function api_note_url(note_uid)
{
    return `/api/v1/notes/${encodeURIComponent(note_uid)}`;
}

function api_note_file_url(note_uid, path)
{
    const encoded_path = String(path).split('/').map(encodeURIComponent).join('/');
    return `${api_note_url(note_uid)}/files/${encoded_path}`;
}

async function api_jobs_list(filters, options)
{
    return http_get_json(urlmod('/api/v1/jobs', filters), options);
}

async function api_jobs_create({job_name, note_uid})
{
    return http_post_json(`/api/v1/jobs/${job_name}`, {note_uid: await server_note_uid(note_uid)}, {timeout: JOB_CHANGE_TIMEOUT_MS});
}

async function api_jobs_confirm({job_uid})
{
    await http_post_json(`/api/v1/jobs/${job_uid}/confirm`, {}, {timeout: JOB_CHANGE_TIMEOUT_MS})
        .catch(e => throw_unless_gone(e, api_jobs_list, v => v.uid === job_uid));
}
