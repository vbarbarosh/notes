// Attach files immediately, patch body later. A note sent while its files are
// still on their way leaves the composer at once: its text is saved, the files
// follow, and one that fails comes back here, next to the note being written.

const NOTES_NEW_UNDO_MS = 10000;
const NOTES_NEW_SESSION_CHECK_MS = 5000;
const NOTES_NEW_TITLE_BY_KIND = {audio: 'Record a voice', video: 'Record a video', screen: 'Record the screen'};

let notes_new_attachment_uid_seq = 0;
let notes_new_uid_seq = 0;

app.component('notes-new', {
    emits: ['refresh', 'create-start', 'create-done', 'create-fail', 'files-done', 'hold'],
    template: `
        <div v-bind:class="['notes-new-bar', {droppable: !!drag_target, dropping: is_drop_here}]" ref="bar">
            <textarea
                v-model="new_body"
                v-autosize
                rows="1"
                placeholder="Write your note here..."
                v-on:keydown.enter.exact.prevent="submit"
                v-on:paste="paste"
                ref="textarea"
                class="notes-new-bar-input" />
            <div v-if="(can_record_audio || can_record_video || can_record_screen)" class="notes-new-bar-record">
                <button
                    v-if="can_record_audio"
                    v-on:click="click_icon_microphone"
                    v-bind:class="['notes-new-bar-device', device_class('audio')]"
                    v-bind:title="device_title('audio')"
                    v-bind:aria-pressed="is_device_on('audio')"
                    type="button"
                ><i v-bind:class="['ti', (is_recording_of('audio') ? 'ti-player-stop' : 'ti-microphone')]" aria-hidden="true" /></button>
                <button
                    v-if="can_record_video"
                    v-on:click="click_icon_video"
                    v-bind:class="['notes-new-bar-device', device_class('video')]"
                    v-bind:title="device_title('video')"
                    v-bind:aria-pressed="is_device_on('video')"
                    type="button"
                ><i v-bind:class="['ti', (is_recording_of('video') ? 'ti-player-stop' : 'ti-video')]" aria-hidden="true" /></button>
                <button
                    v-if="can_record_screen"
                    v-on:click="click_icon_screen_share"
                    v-bind:class="['notes-new-bar-device', device_class('screen')]"
                    v-bind:title="device_title('screen')"
                    v-bind:aria-pressed="is_device_on('screen')"
                    type="button"
                ><i v-bind:class="['ti', (is_recording_of('screen') ? 'ti-player-stop' : 'ti-screen-share')]" aria-hidden="true" /></button>
            </div>
            <button
                class="notes-new-bar-attach"
                v-on:click="openFileDialog"
                v-bind:title="'Attach files'"
                type="button"
            >📎</button>
            <input
                type="file"
                multiple
                hidden
                ref="fileInput"
                v-on:change="onFileSelect"
            >
            <button
                class="notes-new-bar-submit"
                v-bind:disabled="!canSubmit"
                v-on:click="submit"
                title="Save note"
                type="button"
            >➤</button>
        </div>

        <div ref="under" class="notes-new-under">
            <note-recorder
                v-on:change="change_recorder"
                v-on:recorded="recorded"
                v-on:discarded="discarded"
                v-on:interrupted="interrupted"
                ref="recorder" />
            <screen-recorder
                v-on:change="change_recorder"
                v-on:recorded="recorded"
                v-on:discarded="discarded"
                v-on:interrupted="interrupted"
                ref="screen_recorder" />

            <transition name="notes-new-fold">
                <div v-if="notice" class="notes-new-fold" role="status">
                    <div>
                        <div class="notes-new-notice">
                            <div class="notes-new-notice-text">{{ notice.text }}</div>
                            <button v-if="notice.recording" v-on:click="click_undo" class="notes-new-notice-button" type="button">Undo</button>
                            <button v-on:click="click_notice_close" class="notes-new-notice-button" type="button">Close</button>
                        </div>
                    </div>
                </div>
            </transition>

            <div class="notes-new-rows">
                <transition-group v-on:after-enter="after_enter_row" name="notes-new-fold">
                    <div v-for="row in rows" v-bind:key="row.attachment.uid" class="notes-new-fold">
                        <div>
                            <div v-bind:class="['notes-new-row', {failed: row.attachment.is_failed}]">
                                <div class="notes-new-row-main">
                                    <recording-player
                                        v-if="row.attachment.recording"
                                        v-bind:file="row.attachment.file"
                                        v-bind:kind="row.attachment.recording.kind"
                                        v-bind:seconds="row.attachment.recording.seconds"
                                        v-bind:quiet="(recorder.state === 'recording')">
                                        <div class="notes-new-row-name">
                                            <span v-bind:title="row.attachment.name">{{ row.attachment.name }}</span>
                                            <span class="notes-new-row-state">{{ row.state_label }}</span>
                                        </div>
                                    </recording-player>
                                    <div v-else class="notes-new-row-name file">
                                        <span v-bind:title="row.attachment.name">📎 {{ row.attachment.name }}</span>
                                        <span class="notes-new-row-state">{{ row.state_label }}</span>
                                    </div>
                                    <button
                                        v-on:click="removeFile(row.draft, row.attachment)"
                                        v-bind:aria-label="('Remove ' + row.attachment.name)"
                                        class="notes-new-row-remove"
                                        type="button"
                                        title="Remove"
                                    ><i class="ti ti-x" aria-hidden="true" /></button>
                                </div>
                                <div v-if="row.attachment.is_failed" class="notes-new-row-failure" role="alert">
                                    <div class="notes-new-row-failure-text">{{ row.failure }}</div>
                                    <button v-if="(row.attachment.state === 'failed')" v-on:click="click_try_again(row)" class="notes-new-row-button" type="button">Try again</button>
                                    <button v-on:click="click_save_to_disk(row.attachment)" class="notes-new-row-button" type="button">Save to disk</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </transition-group>
            </div>

            <transition name="notes-new-fold">
                <div v-if="chips.length" class="notes-new-fold">
                    <transition-group name="notes-new-chip" tag="div" class="notes-new-bar-files">
                        <div v-for="attachment in chips" v-bind:key="attachment.uid" class="notes-new-bar-file">
                            <span class="file-icon">📎</span>
                            <span class="notes-new-bar-file-name">{{ attachment.name }}</span>
                            <span v-if="(attachment.state === 'uploading')" class="notes-new-row-state">uploading…</span>
                            <button v-on:click.stop="removeFile(draft, attachment)" title="Remove" class="notes-new-bar-file-remove">✖️</button>
                        </div>
                    </transition-group>
                </div>
            </transition>
        </div>
    `,
    data: function () {
        return {
            new_body: load_typed(NEW_BODY_STORAGE_KEY, ''),
            // The note being written: a note on the server from its first file on.
            draft: notes_new_draft(),
            // Notes already sent, while some of their files are not there yet.
            sent_drafts: [],
            notice: null,
            recorder: {state: 'idle', kind: null},
            // The element under the files that are dragged over the page.
            drag_target: null,
        }
    },
    computed: {
        canSubmit: function () {
            return !!this.new_body.trim() || this.draft.attachments.length || this.is_recording;
        },
        can_record_audio: function () {
            return notes_new_can_record('audio');
        },
        can_record_video: function () {
            return notes_new_can_record('video');
        },
        can_record_screen: function () {
            return can_capture_screen();
        },
        is_recording: function () {
            return ['recording', 'paused', 'finishing'].includes(this.recorder.state);
        },
        // Recordings and failed files get a row each, the other files a chip.
        rows: function () {
            const out = [];
            for (const draft of this.sent_drafts) {
                for (const attachment of draft.attachments) {
                    if (attachment.is_failed) {
                        out.push(notes_new_row(draft, attachment));
                    }
                }
            }
            for (const attachment of this.draft.attachments) {
                if (attachment.recording || attachment.is_failed) {
                    out.push(notes_new_row(this.draft, attachment));
                }
            }
            return out;
        },
        chips: function () {
            return this.draft.attachments.filter(v => !v.recording && !v.is_failed);
        },
        is_drop_here: function () {
            const target = this.drag_target;
            return !!target && [this.$refs.bar, this.$refs.under].some(v => v.contains(target));
        },
        // The composer stays in sight while it records, plays or tells something,
        // and while files look for a place to be dropped.
        is_held: function () {
            return (this.recorder.state !== 'idle') || !!this.notice || !!this.rows.length || !!this.drag_target;
        },
        // Closing the page now would lose what is nowhere else yet.
        is_unsaved: function () {
            const attachments = [...this.sent_drafts, this.draft].flatMap(v => v.attachments);
            const is_note_on_its_way = this.sent_drafts.some(v => !v.sent_at);
            return this.is_recording || is_note_on_its_way || attachments.some(v => (v.state !== 'done') && !v.is_on_disk);
        },
    },
    watch: {
        new_body: function () {
            save_typed(NEW_BODY_STORAGE_KEY, this.new_body);
        },
        is_held: function () {
            this.$emit('hold', this.is_held);
        },
        is_unsaved: function () {
            if (this.is_unsaved) {
                window.addEventListener('beforeunload', this.beforeunload_window);
            }
            else {
                window.removeEventListener('beforeunload', this.beforeunload_window);
            }
        },
    },
    methods: {
        // Every file of a draft waits for the same note, however many are
        // attached before the server has answered.
        ensureNote: async function (draft, body = '') {
            if (!draft.note_promise) {
                draft.uid ??= notes_new_uid();
                draft.note_promise = notes_new_note_create(draft, body);
                new_note_uids.set(draft.uid, draft.note_promise);
            }
            return draft.note_promise;
        },
        openFileDialog: function () {
            this.$refs.fileInput.click();
        },
        onFileSelect: function (event) {
            const files = Array.from(event.target.files);
            // An input that keeps its value stays silent when the same file is chosen again.
            event.target.value = '';
            this.attachFiles(files);
        },
        attachFiles: function (files) {
            for (const file of files) {
                this.attach(this.draft, file, null);
            }
            this.$refs.textarea.focus();
        },
        attach: function (draft, file, recording) {
            const attachment = Vue.reactive({
                uid: ++notes_new_attachment_uid_seq,
                name: file.name,
                file,
                recording, // {kind, seconds}, or null for a file that was picked or pasted
                state: 'uploading', // uploading | done | failed
                is_failed: false, // since the first failure and until it is done
                is_on_disk: false,
                error: '',
                item: null, // the file as the note lists it
                promise: null,
            });
            draft.attachments.push(attachment);
            this.upload(draft, attachment);
        },
        // Never rejects: a failure is shown on the attachment, where it can be
        // tried again. A file on its way is not sent a second time.
        upload: function (draft, attachment) {
            if (!attachment.promise || (attachment.state !== 'uploading')) {
                attachment.state = 'uploading';
                attachment.item = null;
                attachment.promise = notes_new_attachment_upload(attachment, () => this.ensureNote(draft));
            }
            return attachment.promise;
        },
        removeFile: async function (draft, attachment) {
            const index = draft.attachments.indexOf(attachment);
            draft.attachments.splice(index, 1);
            this.forget_sent();
            if (attachment.recording) {
                this.notify_undo('Recording removed.', {file: attachment.file, ...attachment.recording});
            }
            // One still on its way is removed as soon as it is there.
            await attachment.promise;
            if (attachment.state !== 'done') {
                return;
            }
            try {
                await api_notes_remove_file({note_uid: draft.note_uid, filename: attachment.item.path});
            }
            catch (error) {
                console.warn(error);
                draft.attachments.splice(index, 0, attachment);
                this.notify(`${attachment.name} was not removed: ${await notes_new_error_text(error)}.`);
            }
        },
        submit: async function () {
            // A recording that still runs belongs to the note being sent.
            if (this.is_recording) {
                this.recorder_of(this.recorder.kind).finish('send');
                return;
            }
            if (!this.canSubmit) {
                return;
            }
            const body = this.new_body;
            try {
                check_note_text(body);
            }
            catch (error) {
                this.notify(`The note was not saved. ${error.message}.`);
                return;
            }
            const draft = this.draft;
            for (const attachment of draft.attachments) {
                if (attachment.state === 'failed') {
                    this.upload(draft, attachment);
                }
            }
            const has_no_text = !!draft.note_promise; // made for its files
            const note_promise = this.ensureNote(draft, body);
            const uid = draft.note_uid || draft.uid;
            this.$emit("create-start", {uid, note_uid: draft.note_uid, body, files: notes_new_files(draft)});
            this.sent_drafts.push(draft);
            this.resetAll();
            try {
                const note_uid = await note_promise;
                if (has_no_text) {
                    await api_notes_update({note_uid, body});
                }
            }
            catch (error) {
                console.warn(error);
                this.sent_drafts = this.sent_drafts.filter(v => v !== draft);
                this.$emit("create-fail", {uid, draft, body, error}); // and the page calls restore()
                return;
            }
            draft.sent_at = new Date();
            this.$emit("create-done", {
                uid,
                note_uid: draft.note_uid,
                body,
                files: notes_new_files(draft),
                pending_create: draft.attachments.some(v => v.state === 'uploading'),
            });
            await this.settle(draft);
        },
        // The files that were still on their way when the note was sent.
        settle: async function (draft) {
            await Promise.all(draft.attachments.map(v => v.promise));
            const attachments = draft.attachments.filter(v => v.state === 'done');
            this.$emit('files-done', {note_uid: draft.note_uid, files: attachments.map(v => v.item)});
            this.forget_sent();
            this.$emit("refresh");
        },
        forget_sent: function () {
            this.sent_drafts = this.sent_drafts.filter(v => !v.sent_at || v.attachments.some(vv => vv.state !== 'done'));
        },
        // The note was deleted: nobody misses a file that does not reach it any more.
        forget_files: function (note_uid) {
            this.sent_drafts = this.sent_drafts.filter(v => v.note_uid !== note_uid);
        },
        // Back to the field, together with what was written there since.
        restore: async function ({draft, body, error}) {
            const later_draft = this.draft;
            this.add_body(body);
            this.draft = draft;
            if (draft.note_uid && (error.response?.status === 404)) {
                // Its note was deleted, on its card or elsewhere: the files go to a new one.
                Object.assign(draft, {note_uid: null, note_promise: null});
                for (const attachment of draft.attachments) {
                    this.upload(draft, attachment);
                }
            }
            for (const attachment of later_draft.attachments) {
                this.attach(draft, attachment.file, attachment.recording);
            }
            this.focus_if_free(); // the text may have been typed on the card, which is gone
            this.notify(`The note was not saved: ${await notes_new_error_text(error)}. It is back in the field.`);
        },
        // Before what is written here already.
        add_body: function (body) {
            this.new_body = [body, this.new_body].filter(v => v.trim()).join('\n\n');
        },
        // A text that has no note begins a new one.
        show_body: function (body) {
            this.add_body(body.trimEnd());
            this.$refs.textarea.focus();
        },
        notify: function (text) {
            clearTimeout(this.notice_timer);
            this.notice = {text, recording: null};
        },
        notify_undo: function (text, recording) {
            this.notify(text);
            this.notice.recording = recording;
            this.notice_timer = setTimeout(this.click_notice_close, NOTES_NEW_UNDO_MS);
        },
        recorder_of: function (kind) {
            return (kind === 'screen') ? this.$refs.screen_recorder : this.$refs.recorder;
        },
        // One recording at a time: the button of one recorder ends what runs in
        // the other, and keeps it.
        press_device: async function (kind) {
            const other = this.recorder_of((kind === 'screen') ? 'video' : 'screen');
            await other.finish('keep');
            // Why nothing was kept is not told beside a new recording.
            other.close();
            await this.recorder_of(kind).press(kind);
        },
        change_recorder: function (recorder) {
            // The recorder that ended may tell so after the next one has begun.
            if ((recorder.state === 'idle') && (recorder.kind !== this.recorder.kind)) {
                return;
            }
            this.recorder = recorder;
            if (recorder.state === 'opening') {
                this.click_notice_close();
            }
        },
        recorded: function ({file, kind, seconds, is_sent}) {
            this.attach(this.draft, file, {kind, seconds});
            if (is_sent) {
                this.recorder = {state: 'idle', kind: null};
                this.submit();
            }
            this.focus_if_free();
        },
        discarded: function ({file, kind, seconds}) {
            this.notify_undo('Recording discarded.', {file, kind, seconds});
            this.focus_if_free();
        },
        interrupted: function (text) {
            this.notify(text);
        },
        // The button that was pressed is gone, and the focus with it: the field
        // takes it, unless the person already works somewhere else.
        // On a phone it stays out of it: the keyboard would cover the recording.
        focus_if_free: async function () {
            if (matchMedia('(pointer: coarse)').matches) {
                return;
            }
            await this.$nextTick();
            const active = document.activeElement;
            if (!active || (active === document.body) || active.closest('.note-recorder, .notes-new-bar-record, .screen-stage')) {
                this.$refs.textarea.focus({preventScroll: true});
            }
        },
        is_device_on: function (kind) {
            return !['idle', 'failed'].includes(this.recorder.state) && (this.recorder.kind === kind);
        },
        is_recording_of: function (kind) {
            return this.is_recording && (this.recorder.kind === kind);
        },
        device_class: function (kind) {
            return {on: this.is_device_on(kind), recording: this.is_recording_of(kind)};
        },
        device_title: function (kind) {
            if (this.is_recording_of(kind)) {
                return 'Stop recording';
            }
            if (this.is_device_on(kind)) {
                return (kind === 'video') ? 'Close the camera' : 'Cancel';
            }
            return NOTES_NEW_TITLE_BY_KIND[kind];
        },
        // The rows scroll once there are many: a new one is never left out of sight.
        after_enter_row: function (element) {
            element.scrollIntoView({block: 'nearest', behavior: 'smooth'});
        },
        click_icon_microphone: function () {
            this.press_device('audio');
        },
        click_icon_video: function () {
            this.press_device('video');
        },
        click_icon_screen_share: function () {
            this.press_device('screen');
        },
        click_undo: function () {
            const {file, kind, seconds} = this.notice.recording;
            this.click_notice_close();
            this.attach(this.draft, file, {kind, seconds});
        },
        click_notice_close: function () {
            clearTimeout(this.notice_timer);
            this.notice = null;
        },
        click_try_again: async function ({draft, attachment}) {
            await this.upload(draft, attachment);
            if (draft.sent_at) {
                await this.settle(draft);
            }
        },
        click_save_to_disk: function (attachment) {
            const url = URL.createObjectURL(attachment.file);
            const link = document.createElement('a');
            link.href = url;
            link.download = attachment.name;
            link.click();
            attachment.is_on_disk = true;
            // The browser reads the file after the click has returned.
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        },
        beforeunload_window: function (event) {
            event.preventDefault();
            // Safari and older Chrome ask only for this one.
            event.returnValue = '';
        },
        paste: async function (event) {
            const items = event.clipboardData && event.clipboardData.items;
            if (!items) {
                return;
            }
            const files = [];
            for (let i = 0, end = items.length; i < end; ++i) {
                const item = items[i];
                if (item.kind === 'file') {
                    const file = item.getAsFile();
                    if (file) {
                        files.push(file);
                    }
                }
            }
            if (files.length) {
                this.attachFiles(files);
            }
        },
        // The next element is entered before this one is left: only the last one
        // that is left ends the drag over the page.
        dragenter_window: function (event) {
            if (notes_new_has_files(event)) {
                this.drag_target = event.target;
            }
        },
        dragleave_window: function (event) {
            if (event.target === this.drag_target) {
                this.drag_target = null;
            }
        },
        dragover_window: function (event) {
            if (!notes_new_has_files(event)) {
                return;
            }
            // Nobody takes the files here, and the cursor says so.
            if (!event.defaultPrevented && !this.is_drop_here) {
                event.dataTransfer.dropEffect = 'none';
            }
            event.preventDefault();
        },
        // A file dropped beside every target would open in place of the page.
        drop_window: function (event) {
            if (!notes_new_has_files(event)) {
                return;
            }
            event.preventDefault();
            if (this.is_drop_here) {
                this.drop_files(event);
            }
            this.drag_target = null;
        },
        // Takes what the dialog of the clip takes: files, one or many, no folders.
        drop_files: function (event) {
            const items = Array.from(event.dataTransfer.items).filter(v => v.kind === 'file');
            const file_items = items.filter(v => !v.webkitGetAsEntry()?.isDirectory);
            this.attachFiles(file_items.map(v => v.getAsFile()).filter(Boolean));
            if (file_items.length < items.length) {
                this.notify('A folder cannot be attached: open it and drop its files.');
            }
        },
        // The browser may bring back something else than what the tab keeps: the whole
        // page from its memory, or, in a tab opened again, an older copy of the field.
        // That copy is all there is after the browser itself was ended, as phones do.
        take_kept_body: function () {
            this.new_body = load_typed(NEW_BODY_STORAGE_KEY, null) ?? this.$refs.textarea.value;
            this.$refs.textarea.value = this.new_body;
        },
        pageshow_window: function (event) {
            if (event.persisted) {
                this.take_kept_body();
            }
        },
        resetAll: function () {
            this.draft = notes_new_draft();
            this.new_body = "";
            this.click_notice_close();
        }
    },
    created: function () {
        this.notice_timer = null;
    },
    mounted: function () {
        // The browser fills the field right after this event, and tells nobody.
        document.addEventListener('DOMContentLoaded', () => setTimeout(this.take_kept_body, 0));
        window.addEventListener('pageshow', this.pageshow_window);
        window.addEventListener('dragenter', this.dragenter_window);
        window.addEventListener('dragleave', this.dragleave_window);
        window.addEventListener('dragover', this.dragover_window);
        window.addEventListener('drop', this.drop_window);
    },
    unmounted: function () {
        clearTimeout(this.notice_timer);
        window.removeEventListener('beforeunload', this.beforeunload_window);
        window.removeEventListener('pageshow', this.pageshow_window);
        window.removeEventListener('dragenter', this.dragenter_window);
        window.removeEventListener('dragleave', this.dragleave_window);
        window.removeEventListener('dragover', this.dragover_window);
        window.removeEventListener('drop', this.drop_window);
    },
});

// `uid` is the page's own name of the note, from when it is asked for; `note_uid` the server's.
function notes_new_draft()
{
    return {uid: null, note_uid: null, note_promise: null, attachments: [], sent_at: null};
}

// Begins as the server would name the note now: the card shows its date.
function notes_new_uid()
{
    const [day, time] = new Date().toISOString().replace(/[-:]/g, '').split(/[T.]/);
    return `${day}_${time}_${++notes_new_uid_seq}`;
}

async function notes_new_note_create(draft, body)
{
    try {
        const note = await api_notes_create({body});
        draft.note_uid = notes_new_answer_field(note, 'uid');
        return draft.note_uid;
    }
    catch (error) {
        draft.note_promise = null;
        throw error;
    }
}

async function notes_new_attachment_upload(attachment, ensure_note)
{
    try {
        const note_uid = await ensure_note();
        const item = await do_upload_file(note_uid, attachment.file);
        attachment.name = notes_new_answer_field(item, 'path');
        attachment.item = item;
        attachment.is_failed = false;
        attachment.state = 'done';
    }
    catch (error) {
        console.warn(error);
        attachment.error = await notes_new_error_text(error);
        attachment.is_failed = true;
        attachment.state = 'failed';
    }
}

// The files of a note as its card shows them, those on their way included.
function notes_new_files(draft)
{
    const out = [];
    for (const attachment of draft.attachments) {
        out.push(attachment.item || {
            path: notes_new_free_path(attachment.name, out.map(v => v.path)),
            url: '',
            thumbnail_url: null,
            mime: attachment.file.type || 'application/octet-stream',
            details: null,
            size: attachment.file.size,
            uploading: true,
        });
    }
    return out;
}

function notes_new_free_path(name, taken_paths)
{
    let path = name;
    for (let i = 2; taken_paths.includes(path); ++i) {
        path = `${name} (${i})`;
    }
    return path;
}

function notes_new_row(draft, attachment)
{
    return {
        draft,
        attachment,
        state_label: (attachment.state === 'uploading') ? 'uploading…' : format_bytes(attachment.file.size),
        failure: notes_new_failure(draft, attachment),
    };
}

function notes_new_failure(draft, attachment)
{
    const where = draft.sent_at
        ? `Not in the note sent at ${format_date(draft.sent_at).slice(11, 16)}`
        : 'Not uploaded';
    const kept = attachment.is_on_disk ? 'It is saved on your disk.' : 'It is kept while this page is open.';
    if (attachment.state === 'uploading') {
        return `${where} yet, trying once more. ${kept}`;
    }
    return `${where}: ${attachment.error}. ${kept}`;
}

// The app stands behind a sign-in proxy. Without a session a POST is sent on to
// the sign-in page, and that page comes back as if it were the app's answer: only
// the field that every answer of the app has tells that the note is saved.
function notes_new_answer_field(answer, field)
{
    if (!answer?.[field]) {
        throw Object.assign(new Error(`The answer has no ${field}`), {is_signed_out: true});
    }
    return answer[field];
}

// A PATCH or a DELETE without a session goes round the sign-in page until the
// browser gives up, and that looks like a server that does not answer.
async function notes_new_is_signed_out()
{
    try {
        const response = await fetch('/api/v1/notes?limit=1', {
            cache: 'no-store',
            redirect: 'manual',
            signal: AbortSignal.timeout(NOTES_NEW_SESSION_CHECK_MS),
        });
        return response.type === 'opaqueredirect';
    }
    catch {
        return false;
    }
}

function notes_new_has_files(event)
{
    return event.dataTransfer.types.includes('Files');
}

async function notes_new_error_text(error)
{
    if (error.is_signed_out || (!error.response && await notes_new_is_signed_out())) {
        return 'you are signed out. Open the notes in another tab, sign in there, then try again';
    }
    if (error.is_unreadable) {
        return 'the browser could not read the file';
    }
    if (!error.response) {
        return 'the server did not answer';
    }
    return `the server refused (${server_message(error.response.data) || error.response.status})`;
}

function notes_new_can_record(kind)
{
    return !!navigator.mediaDevices?.getUserMedia && !!recording_type(kind);
}


css`
    .notes-new-bar {
        display: flex;
        align-items: center;
        gap: 9px;
        background: var(--color-surface);
        border-radius: 8px;
        border: 1.5px solid var(--color-line);
        box-shadow: 0 2px 10px var(--color-shadow-card);
        padding: 0 14px 0 14px;
        min-height: 48px;
        max-width: 680px;
        margin: 30px auto 30px;
        position: relative;
    }

    .notes-new-bar:has(textarea:focus) {
        position: sticky;
        top: 30px;
        box-shadow: 0 4px 18px var(--color-shadow-hover);
        border-color: var(--color-focus);
    }

    /* Files dragged over the page: here they may be dropped. */
    .notes-new-bar.droppable {
        outline: 2px dashed #2486fd;
    }

    .notes-new-bar.dropping {
        background: var(--color-ok-soft);
    }

    .notes-new-bar-input {
        margin: 0;
        flex: 1 1 auto;
        background: transparent;
        border: none;
        outline: none;
        font-size: 1.07rem;
        color: var(--color-text);
        min-height: 38px;
        max-height: 180px;
        padding: 12px 0;
        resize: none;
        font-family: inherit;
        overflow-y: auto;
    }

    .notes-new-bar-input::placeholder {
        color: var(--color-placeholder);
        opacity: 1;
    }

    /* A narrow window leaves less room than the words of the placeholder take. */
    .notes-new-bar-input:placeholder-shown {
        white-space: nowrap;
        overflow: hidden;
    }

    @media (max-width: 420px) {
        .notes-new-bar-input::placeholder {
            font-size: 0.93rem;
        }
    }

    .notes-new-bar-record {
        flex: none;
        display: flex;
        gap: 2px;
    }

    .notes-new-bar-device {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 34px;
        padding: 0;
        border-radius: 4px;
        background: none;
        color: var(--color-icon-muted);
        font-size: 20px;
        transition: background 0.14s, color 0.13s;
    }

    .notes-new-bar-device:hover,
    .notes-new-bar-device:focus-visible,
    .notes-new-bar-device.on {
        background: var(--color-select);
        color: var(--color-accent-text);
    }

    .notes-new-bar-device.recording {
        background: var(--color-tint-red-bg);
        color: var(--color-record);
    }

    .notes-new-bar-attach {
        background: none;
        border: none;
        font-size: 1.28em;
        color: var(--color-icon-muted);
        cursor: pointer;
        margin: 0 2px;
        padding: 3px 4px;
        border-radius: 4px;
        transition: background 0.14s, color 0.13s;
        display: flex;
        align-items: center;
        justify-content: center;
    }

    .notes-new-bar-attach:hover,
    .notes-new-bar-attach:focus {
        background: var(--color-select);
        color: var(--color-accent-text);
    }

    .notes-new-bar-submit {
        background: #6376f1;
        border: none;
        border-radius: 6px;
        width: 36px;
        height: 36px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #fff;
        font-size: 1.3em;
        margin-left: 3px;
        cursor: pointer;
        box-shadow: 0 2px 6px var(--color-shadow-soft);
        transition: background 0.16s, box-shadow 0.14s;
    }

    .notes-new-bar-submit:disabled {
        background: var(--color-button);
        color: var(--color-icon-muted);
        cursor: not-allowed;
        box-shadow: none;
    }

    .notes-new-bar-submit:hover:enabled {
        background: #384b92;
    }

    /* What opens under the bar: the recorder, a notice, the attachments. Each
       one brings its own gap, so an empty place takes no room. */
    .notes-new-under {
        display: flow-root;
        max-width: 680px;
        margin: -20px auto 20px;
    }

    /* A row of the grid that goes to nothing. Its child is a bare box: padding
       and borders do not shrink, they would be left over and jump at the end. */
    .notes-new-fold {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: 1fr;
        margin-bottom: 10px;
        transition: grid-template-rows 0.22s ease, margin-bottom 0.22s ease, opacity 0.22s ease;
    }

    .notes-new-fold > * {
        min-height: 0;
        overflow: hidden;
    }

    .notes-new-fold-enter-from,
    .notes-new-fold-leave-to {
        grid-template-rows: 0fr;
        margin-bottom: 0;
        opacity: 0;
    }

    /* The focused bar keeps 30px from the top of the window. With something
       open under it the whole panel does, or the bar would slide over it. */
    .sticky-head:has(.notes-new-fold) {
        top: 0;
    }

    /* A window without room for the notes list and the media player beside the
       column: while something is open here, the panel lies over the two. */
    @media (max-width: 1060px), (max-height: 500px) {
        .sticky-head:has(.notes-new-fold) {
            z-index: 510;
        }
    }

    .notes-new-notice {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 8px 6px 14px;
        border: 1px solid var(--color-line);
        border-radius: 8px;
        background: var(--color-surface-tint);
        color: var(--color-text);
        font-size: 0.92rem;
        line-height: 1.35;
    }

    .notes-new-notice-text {
        flex: 1 1 auto;
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .notes-new-notice-button,
    .notes-new-row-button {
        flex: none;
        height: 30px;
        padding: 0 10px;
        border-radius: 6px;
        font-family: inherit;
        font-size: 0.88rem;
        white-space: nowrap;
    }

    /* Many recordings scroll here instead of pushing the page out of sight. */
    .notes-new-rows {
        max-height: 34vh;
        overflow-y: auto;
    }

    .notes-new-row {
        border: 1px solid var(--color-line);
        border-radius: 8px;
        background: var(--color-surface);
    }

    .notes-new-row.failed {
        border-color: var(--color-tint-red-line);
    }

    .notes-new-row-main {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 7px 8px 7px 10px;
    }

    .notes-new-row-name {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        align-items: baseline;
        gap: 8px;
        color: var(--color-text-ink);
        font-size: 0.92rem;
        line-height: 1.35;
    }

    .notes-new-row-name > span:first-child {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .notes-new-row-name.file {
        padding: 4px 0;
    }

    .notes-new-row-state {
        flex: none;
        color: var(--color-text-2);
        font-size: 0.8rem;
        white-space: nowrap;
    }

    .notes-new-row-remove {
        flex: none;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        padding: 0;
        border-radius: 6px;
        background: none;
        color: var(--color-danger-ink);
        font-size: 17px;
    }

    .notes-new-row-remove:hover {
        background: var(--color-tint-red-bg);
        color: var(--color-tint-red-fg);
    }

    .notes-new-row-failure {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 7px 8px 7px 14px;
        background: var(--color-tint-red-bg);
        color: var(--color-tint-red-fg);
        font-size: 0.92rem;
        line-height: 1.35;
    }

    .notes-new-row-failure-text {
        flex: 1 1 220px;
        min-width: 0;
        overflow-wrap: anywhere;
    }

    /* The reason takes the whole row, its buttons the next one. */
    @media (max-width: 460px) {
        .notes-new-row-failure {
            justify-content: flex-end;
        }

        .notes-new-row-failure-text {
            flex-basis: 100%;
        }
    }

    .notes-new-bar-files {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
    }

    .notes-new-chip-enter-active,
    .notes-new-chip-leave-active {
        transition: opacity 0.2s ease;
    }

    .notes-new-chip-enter-from,
    .notes-new-chip-leave-to {
        opacity: 0;
    }

    .notes-new-bar-file {
        display: flex;
        align-items: center;
        min-width: 0;
        max-width: 100%;
        box-sizing: border-box;
        padding: 4px 10px 4px 6px;
        border-radius: 6px;
        background: var(--color-select);
        color: var(--color-text-ink);
        font-size: 0.98em;
        box-shadow: 0 1px 5px var(--color-shadow-soft);
        gap: 7px;
        border: 1px solid var(--color-line);
    }

    .notes-new-bar-file-name {
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .notes-new-bar-file .file-icon {
        font-size: 1.1em;
        margin-right: 2px;
    }

    .notes-new-bar-file-remove {
        background: none;
        border: none;
        color: var(--color-danger-ink);
        font-size: 1.1em;
        margin-left: 5px;
        cursor: pointer;
        transition: color 0.13s;
        padding: 0;
        border-radius: 3px;
    }

    .notes-new-bar-file-remove:hover {
        color: #e02543;
    }

`;
