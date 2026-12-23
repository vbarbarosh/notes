app.component('note-card', {
    props: {
        note: {type: Object, required: true},
        jobs: {type: Array, default: () => []},
        terminals: {type: Boolean, default: false}, // whether a terminal can be opened here
        activeUid: {type: String, default: null},
        editing: {type: Map, default: () => new Map()}, // uid → {body}, the texts being typed (owned by parent)
        selectedTags: {type: Array, default: () => []},
        excludedTags: {type: Array, default: () => []},
        hoveredNoteUid: {type: String, default: null},
        hoveredFilePath: {type: String, default: null},
        playingYoutubeId: {type: String, default: null},
    },
    emits: [
        'activate',
        'deactivate',
        'toggle-tag',
        'filter-links',
        'play-youtube',
        'open-terminal',
        'refresh-jobs',
        'edit',
        'edit-save',
        'edit-cancel',
        'remove',
        'remove-file',
        'hover-file',
        'play-file',
        'upload',
    ],
    template: `
        <div v-on:paste="paste_note"
             v-on:mouseover="$emit('activate', note)"
             v-on:mouseleave="$emit('deactivate', note)"
             v-on:dragenter="dragenter_note"
             v-on:dragover="dragover_note"
             v-on:dragleave="dragleave_note"
             v-on:drop="drop_note"
             v-bind:class="{dropping: dropping, active: (activeUid === note.uid)}"
             class="note-card"
             tabindex="-1">
            <h2 class="rel flex-row-cl gap5">
                <note-calendar v-bind:value="note.uid" v-bind:data-u="note.uid" class="abs w64 h64" style="top:-32px;left:-96px;" />
                <a
                    v-bind:href="note.prefix"
                    v-bind:class="['note-date', {unsaved: !note.prefix}]"
                    v-bind:title="(note.prefix ? 'Open this note' : 'Not saved yet')">{{ format_note_uid_date(note.uid) }}</a>
                <span v-if="note.name" class="note-header-separator">•</span>
                <span v-if="note.name" class="note-name">{{ note.name }}</span>
                <div class="note-actions mla">
                    <button
                        v-for="action in note_tools"
                        v-bind:key="action.key"
                        v-on:click="action.run($event)"
                        v-bind:title="action.title"
                        type="button">{{ action.label }}</button>
                    <div ref="actions_menu" class="note-actions-menu">
                        <button
                            v-on:click="click_actions_toggle"
                            v-bind:class="{active: menu_open}"
                            v-bind:title="(menu_open ? 'Close actions' : 'Note actions')"
                            type="button">⋯</button>
                        <div v-if="menu_open" class="note-actions-dropdown">
                            <input
                                v-autofocus
                                v-model="action_query"
                                v-on:keydown="keydown_action_query"
                                type="search"
                                placeholder="Search actions">
                            <template v-for="action in matched_actions" v-bind:key="action.key">
                                <a
                                    v-if="action.href"
                                    v-bind:href="action.href"
                                    v-on:click="click_action_link"
                                    class="note-actions-row"
                                    target="_blank"
                                    rel="noopener">
                                    <span v-bind:class="['note-actions-row-icon', action.css]">{{ action.label }}</span>
                                    {{ action.title }}
                                </a>
                                <button
                                    v-else
                                    v-on:click.stop="run_action(action, $event)"
                                    v-bind:disabled="action.disabled"
                                    class="note-actions-row"
                                    type="button">
                                    <span v-bind:class="['note-actions-row-icon', action.css]">{{ action.label }}</span>
                                    {{ action.title }}
                                </button>
                            </template>
                            <div v-if="!matched_actions.length" class="note-actions-empty">No matching actions</div>
                        </div>
                    </div>
                </div>
            </h2>

            <div v-if="note_jobs.length" class="job-list">
                <div v-for="job in note_jobs" v-bind:key="job.uid" class="job-row">
                    <span v-bind:class="['job-status', job.bucket]">{{ job_label(job) }}</span>
                    <button
                        v-if="(job.job_kind === 'terminal' && job.bucket === 'active')"
                        v-on:click="$emit('open-terminal', job)"
                        type="button"
                        title="Open terminal">
                        Open
                    </button>
                    <button
                        v-if="(job.bucket === 'finished' || job.bucket === 'failed')"
                        type="button"
                        v-on:click="click_job_confirm(job)"
                        title="Confirm job">
                        OK
                    </button>
                </div>
            </div>

            <div v-if="note.display_tags.length" class="note-tags">
                <button
                    v-for="tag in note.display_tags"
                    v-bind:key="tag"
                    type="button"
                    v-on:click.stop="$emit('toggle-tag', tag)"
                    v-bind:class="['note-tag', {active: selectedTags.includes(tag), excluded: excludedTags.includes(tag)}]"
                    v-bind:title="tag">
                    {{ tag }}
                </button>
            </div>

            <div v-if="note_links.length" class="note-links">
                <button
                    type="button"
                    v-on:click.stop="$emit('filter-links', note)"
                    class="note-links-filter"
                    title="Show only this note and the notes it is connected to">
                    <i class="ti ti-link" aria-hidden="true"></i>
                    Linked <span>{{ note_links.length }}</span>
                </button>
                <a
                    v-for="link in note_links"
                    v-bind:key="link.uid"
                    v-bind:href="link.prefix"
                    v-bind:class="['note-link', link.direction]"
                    v-bind:title="link_title(link)">
                    <i v-bind:class="['ti', link_icon_class(link)]" aria-hidden="true"></i>
                    {{ link_label(link) }}
                </a>
            </div>

            <div v-if="editor" class="mb20">
                <textarea v-autosize v-model="editor.body" ref="textarea" class="note-input-card-textarea"></textarea>
                <div class="flex-row gap10 mt5">
                    <button v-on:click="$emit('edit-save', note)">💾 Save</button>
                    <button v-on:click="$emit('edit-cancel', note)">🚫 Cancel</button>
                </div>
            </div>
            <markdown v-else-if="note.display_body" v-bind:value="note.display_body" v-bind:prefix="note.prefix" />

            <div v-if="(note.youtube_items.length > 1)" class="youtube-links">
                <button
                    v-for="item in note.youtube_items"
                    v-bind:key="item.id"
                    type="button"
                    v-on:click="$emit('play-youtube', note, item)"
                    v-bind:class="['youtube-link', {active: playingYoutubeId === item.id}]">
                    ▶ {{ item.label }}
                </button>
            </div>

            <fancybox>
                <div class="note-images">
                    <a
                        v-for="file in note.files.filter(v => v.thumbnail_url)"
                        v-bind:key="(note.uid + ':' + file.path)"
                        v-bind:href="(file.url)"
                        v-bind:class="{highlight: is_file_hovered(file)}"
                        target="_blank">
                        <img
                            v-on:mouseover="mouseover_file(file)"
                            v-on:mouseleave="mouseleave_file(file)"
                            v-bind:src="file.thumbnail_url"
                            v-bind:class="{highlight: is_file_hovered(file)}"
                            alt=""
                            loading="lazy"
                            decoding="async"
                            class="flex-static max-ww checkerboard">
                    </a>
                </div>
            </fancybox>

            <div v-bind:class="['note-files', {empty: !note.files.length}]">
                <div class="note-files-toolbar">
                    <div class="note-files-toolbar-left">
                        <div class="note-files-folder">
                            <i class="ti ti-folder" aria-hidden="true"></i>
                        </div>
                        <div class="note-files-meta">
                            <div class="note-files-title">{{ note.files.length ? 'Files' : 'No files' }}</div>
                            <div v-if="note.files.length" class="note-files-summary">{{ note_file_summary }}</div>
                        </div>
                    </div>
                    <div class="note-files-tools">
                        <label v-if="note.files.length" class="note-files-search">
                            <i class="ti ti-search" aria-hidden="true"></i>
                            <input
                                type="search"
                                v-model="file_query"
                                placeholder="Search files">
                        </label>
                        <label class="note-files-upload">
                            <i class="ti ti-upload" aria-hidden="true"></i>
                            Upload
                            <input
                                type="file"
                                multiple
                                v-on:change="change_note_files">
                        </label>
                    </div>
                </div>
                <div v-if="note.files.length" class="note-files-row note-files-head">
                    <div class="note-files-name">Name <i class="ti ti-arrows-sort" aria-hidden="true"></i></div>
                    <div class="note-files-size">Size</div>
                    <div class="note-files-actions">Actions</div>
                </div>
                <template v-if="note.files.length">
                    <div v-for="file in filtered_note_files"
                        v-bind:key="(note.uid + ':' + file.path)"
                        v-bind:data-file-path="file.path"
                        v-on:mouseover="mouseover_file(file)"
                        v-on:mouseleave="mouseleave_file(file)"
                        v-bind:class="['note-files-row', 'note-files-body', {'system-file': is_system_file(file), highlight: is_file_hovered(file)}]">
                        <div class="note-file-name-cell">
                            <div v-bind:class="['note-file-icon', file_type(file)]">
                                <i v-bind:class="['ti', file_icon_class(file)]" aria-hidden="true"></i>
                            </div>
                            <div class="note-file-main">
                                <span class="note-file-name">{{ file.path }}</span>
                                <div v-if="(file.details && file.mime.startsWith('image/'))" class="note-file-media-meta">{{ image_file_summary(file) }}</div>
                                <div v-if="(file.details && file.mime.startsWith('audio/'))" class="note-file-audio-meta">{{ audio_file_summary(file) }}</div>
                                <div v-if="(file.details && file.mime.startsWith('video/'))" class="note-file-media-meta">{{ video_file_summary(file) }}</div>
                                <div v-if="file.uploading" class="note-file-media-meta">Uploading…</div>
                            </div>
                        </div>
                        <div class="note-file-size">{{ format_bytes(file.size) }}</div>
                        <div v-if="!file.uploading" class="note-file-actions">
                            <button
                                v-if="is_media_file(file)"
                                type="button"
                                class="note-file-button play"
                                v-on:click="$emit('play-file', note, file)"
                                v-bind:aria-label="('Play ' + file.path + ' in media player')"
                                title="Play in media player">
                                <i class="ti ti-player-play" aria-hidden="true"></i>
                            </button>
                            <button
                                type="button"
                                class="note-file-button open"
                                v-on:click="click_file_save(file)"
                                v-bind:aria-label="('Open ' + file.path + ' in new tab')"
                                title="Open in new tab">
                                <i class="ti ti-external-link" aria-hidden="true"></i>
                            </button>
                            <button
                                type="button"
                                class="note-file-button delete"
                                v-on:click="$emit('remove-file', note, file)"
                                v-bind:aria-label="('Delete ' + file.path)"
                                title="Delete">
                                <i class="ti ti-trash" aria-hidden="true"></i>
                            </button>
                        </div>
                    </div>
                </template>
                <div v-if="(note.files.length && !filtered_note_files.length)" class="note-files-empty">
                    No matching files
                </div>
            </div>
        </div>
    `,
    data: function () {
        return {
            dropping: false,
            drag_depth: 0,
            file_query: '',
            menu_open: false,
            action_query: '',
        };
    },
    computed: {
        editor: function () {
            return this.editing.get(this.note.uid);
        },
        note_jobs: function () {
            return this.jobs.filter(v => v.note_uid === this.note.uid || String(v.note_uid || '').startsWith(`${this.note.uid}-`));
        },
        // Notes connected to this one, in both directions: `out` is a link written
        // in this note, `in` is another note pointing here, `both` is a pair that
        // links each other.
        note_links: function () {
            const out = [];
            const index_by_uid = new Map();
            for (const link of (this.note.links || [])) {
                index_by_uid.set(link.uid, out.length);
                out.push({...link, direction: 'out'});
            }
            for (const link of (this.note.backlinks || [])) {
                const index = index_by_uid.get(link.uid);
                if (index === undefined) {
                    out.push({...link, direction: 'in'});
                    continue;
                }
                out[index] = {...out[index], direction: 'both'};
            }
            return out;
        },
        note_has_pdf: function () {
            return this.note.files.some(v => v.path.toLowerCase().endsWith('.pdf'));
        },
        // Contextual actions shown in the ⋯ header menu. To add an action,
        // push a descriptor: {key, label, title} plus either {run} for a
        // button (optionally {disabled, css}) or {href, css} for a link.
        note_actions: function () {
            const note = this.note;
            const out = [];
            const jobs = []; // each as [its name, label, title]
            if (note.youtube_items.length) {
                out.push({key: 'youtube-play', label: '▶️', title: 'Play YouTube', css: 'note-play-button', run: () => this.$emit('play-youtube', note, note.youtube_items[0])});
                jobs.push(['youtube-thumbnails', '🖼️', 'Extract YouTube thumbnails']);
                jobs.push(['youtube-mp3', '🎵', 'Extract YouTube MP3']);
                jobs.push(['youtube-video', '🎬', 'Download YouTube video']);
            }
            if (has_facebook_reel(note.body)) {
                jobs.push(['facebook-reel', '📘', 'Download Facebook reel']);
            }
            if (this.terminals) {
                jobs.push(['terminal', '🖥️', 'Open a terminal in this note']);
            }
            for (const [key, label, title] of jobs) {
                out.push({key, label, title, disabled: this.is_job_active(key), run: () => this.start_job(key, title)});
            }
            if (!note.prefix) {
                return out; // no page has it before the server
            }
            if (this.note_has_pdf) {
                out.push({key: 'pdf', label: 'PDF', title: 'Open PDF app', href: `/pdf.html?note=${encodeURIComponent(note.uid)}`, css: 'note-pdf-link'});
            }
            out.push({key: 'fs', label: 'FS', title: 'Open Coding Sandbox', href: `/fs.html?note=${encodeURIComponent(note.uid)}`, css: 'note-app-link'});
            out.push({key: 'api', label: 'API', title: 'Open raw note API response', href: `/api/v1/notes/${encodeURIComponent(note.uid)}`, css: 'note-app-link note-api-link'});
            return out;
        },
        // Note-management tools pinned to the right edge of the header.
        note_tools: function () {
            const note = this.note;
            const out = [];
            out.push({key: 'copy', label: '📋️', title: 'Copy note body', run: this.click_h2_copy});
            out.push({key: 'paste', label: '📥', title: 'Paste image from clipboard', run: this.click_h2_paste});
            out.push({key: 'edit', label: '✏️', title: 'Edit note', run: this.click_h2_edit});
            out.push({key: 'remove', label: '🗑️', title: 'Delete note', run: () => this.$emit('remove', note)});
            return out;
        },
        matched_actions: function () {
            const query = this.action_query.trim().toLowerCase();
            if (!query) {
                return this.note_actions;
            }
            return this.note_actions.filter(v => `${v.label} ${v.title}`.toLowerCase().includes(query));
        },
        filtered_note_files: function () {
            const query = this.file_query.trim().toLowerCase();
            if (!query) {
                return this.note.files;
            }
            return this.note.files.filter(v => String(v.path || '').toLowerCase().includes(query));
        },
        note_file_summary: function () {
            const files = this.filtered_note_files;
            const total_size = files.reduce((sum, file) => sum + Number(file.size || 0), 0);
            const count = this.note.files.length;
            const filtered_count = this.file_query.trim() ? `${files.length} of ` : '';
            return `${filtered_count}${count} file${count === 1 ? '' : 's'} · ${format_bytes(total_size)} total`;
        },
    },
    created: function () {
        // An editor that came back with the page may hold what was saved while the
        // page was being left.
        const {body, original} = this.editor || {};
        if (this.editor && (original === undefined) && (body.trim() === this.note.body.trim())) {
            this.$emit('edit-cancel', this.note);
        }
    },
    mounted: function () {
        document.addEventListener('mousedown', this.mousedown_document);
    },
    unmounted: function () {
        document.removeEventListener('mousedown', this.mousedown_document);
    },
    methods: {
        mousedown_document: function (event) {
            if (!this.menu_open) {
                return;
            }
            if (this.$refs.actions_menu?.contains(event.target)) {
                return;
            }
            this.menu_open = false;
            this.action_query = '';
        },
        // A note may have several terminals at once.
        is_job_active: function (job_name) {
            return (job_name !== 'terminal') && this.note_jobs.some(v => (v.job_name === job_name) && (v.bucket === 'active'));
        },
        job_label: function (job) {
            return [
                job.job_name,
                job.user_friendly_status || job.status,
                job.bucket,
            ].filter(Boolean).join(' · ');
        },
        format_note_uid_date: function (uid) {
            const [label] = String(uid || '').split('-'); // the name after it is shown beside it
            const match = label.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
            if (!match) {
                return label;
            }
            const date = new Date(Date.UTC(
                Number(match[1]),
                Number(match[2]) - 1,
                Number(match[3]),
                Number(match[4]),
                Number(match[5]),
                Number(match[6])
            ));
            if (Number.isNaN(date.getTime())) {
                return label;
            }
            function pad(value) {
                return String(value).padStart(2, '0');
            }
            return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
        },
        link_label: function (link) {
            return link.name || this.format_note_uid_date(link.uid);
        },
        link_title: function (link) {
            const label = this.link_label(link);
            return {
                out: `This note links to ${label}`,
                in: `${label} links to this note`,
                both: `Linked both ways with ${label}`,
            }[link.direction];
        },
        link_icon_class: function (link) {
            return {
                out: 'ti-arrow-narrow-right',
                in: 'ti-arrow-narrow-left',
                both: 'ti-arrows-left-right',
            }[link.direction];
        },
        is_system_file: function (file) {
            return String(file.path || '').toLowerCase().startsWith('apps/');
        },
        file_type: function (file) {
            const path = String(file.path || '').toLowerCase();
            if (path.endsWith('.pdf')) {
                return 'pdf';
            }
            if (path.endsWith('.epub')) {
                return 'epub';
            }
            if (path.endsWith('.zip')) {
                return 'zip';
            }
            if (is_audio_file(file)) {
                return 'audio';
            }
            if (is_video_file(file)) {
                return 'video';
            }
            if (path.endsWith('.png') || path.endsWith('.jpg') || path.endsWith('.jpeg') || path.endsWith('.gif') || path.endsWith('.webp') || path.endsWith('.svg')) {
                return 'image';
            }
            if (path.endsWith('.json')) {
                return 'json';
            }
            return 'file';
        },
        file_icon_class: function (file) {
            return {
                pdf: 'ti-file-type-pdf',
                epub: 'ti-book-2',
                zip: 'ti-file-zip',
                audio: 'ti-music',
                video: 'ti-movie',
                image: 'ti-photo',
                json: 'ti-code',
                file: 'ti-file',
            }[this.file_type(file)];
        },
        is_media_file: function (file) {
            return is_audio_file(file) || is_video_file(file);
        },
        is_file_hovered: function (file) {
            return this.hoveredNoteUid === this.note.uid && this.hoveredFilePath === file.path;
        },
        mouseover_file: function (file) {
            this.$emit('hover-file', this.note.uid, file.path);
        },
        mouseleave_file: function (file) {
            if (this.is_file_hovered(file)) {
                this.$emit('hover-file', null, null);
            }
        },
        click_h2_copy: async function (event) {
            const elem = event.currentTarget;
            const key = 'copy';
            failures_remove(key);
            try {
                await clipboard_write_text(this.note.body);
            }
            catch (error) {
                failures_add({key, title: `Not copied: ${note_label(this.note.body)}`, error});
                return;
            }
            elem.classList.add('copied');
            await Promise.delay(900);
            elem.classList.remove('copied');
        },
        click_h2_paste: async function () {
            const key = 'paste';
            failures_remove(key);
            try {
                this.upload_files(await clipboard_read_pictures());
            }
            catch (error) {
                failures_add({key, title: 'Nothing was pasted', error});
            }
        },
        click_h2_edit: async function () {
            this.$emit('edit', this.note);
            await this.$nextTick();
            this.focus_editor();
        },
        focus_editor: function (options) {
            this.$refs.textarea?.focus(options);
        },
        click_actions_toggle: function () {
            this.menu_open = !this.menu_open;
            this.action_query = '';
        },
        click_action_link: function () {
            this.menu_open = false;
            this.action_query = '';
        },
        keydown_action_query: function (event) {
            if (event.key === 'Escape') {
                this.menu_open = false;
                this.action_query = '';
                return;
            }
            if (event.key !== 'Enter') {
                return;
            }
            const action = this.matched_actions[0];
            if (!action || action.disabled) {
                return;
            }
            return this.run_action(action, event);
        },
        // Returns what the action does: what goes wrong in it is told.
        run_action: function (action, event) {
            this.menu_open = false;
            this.action_query = '';
            if (action.href) {
                window.open(action.href, '_blank');
                return;
            }
            return action.run(event);
        },
        start_job: async function (job_name, title) {
            const key = `job:${this.note.uid}:${job_name}`;
            failures_remove(key);
            if (this.is_job_active(job_name)) {
                return; // tried again, but only the answer had been lost
            }
            try {
                const job = await api_jobs_create({job_name, note_uid: this.note.uid});
                if (job.job_kind === 'terminal') {
                    this.$emit('open-terminal', job);
                }
            }
            catch (error) {
                failures_add({key, title: `Not started: ${title}`, error, retry: () => this.start_job(job_name, title)});
                return;
            }
            this.$emit('refresh-jobs');
        },
        click_job_confirm: async function (job) {
            const key = `confirm:${job.uid}`;
            failures_remove(key);
            try {
                await api_jobs_confirm({job_uid: job.uid});
            }
            catch (error) {
                failures_add({key, title: `Not confirmed: ${job.job_name}`, error, retry: () => this.click_job_confirm(job)});
                return;
            }
            this.$emit('refresh-jobs');
        },
        click_file_save: function (file) {
            window.open(file.url, '_blank');
        },
        change_note_files: function (event) {
            const files = get_event_files(event);
            event.target.value = '';
            this.upload_files(files);
        },
        paste_note: function (event) {
            const files = get_event_files(event);
            if (files.length) {
                failures_remove('paste'); // what 📥 could not do is done
            }
            this.upload_files(files);
        },
        upload_files: function (files) {
            if (files.length) {
                this.$emit('upload', this.note, files);
            }
        },
        dragenter_note: function (event) {
            event.preventDefault();
            this.drag_depth++;
            this.dropping = true;
        },
        dragover_note: function (event) {
            event.preventDefault();
        },
        dragleave_note: function (event) {
            this.drag_depth = Math.max(0, this.drag_depth - 1);
            if (!this.drag_depth) {
                this.dropping = false;
            }
        },
        drop_note: function (event) {
            event.preventDefault();
            this.drag_depth = 0;
            this.dropping = false;
            this.upload_files(get_event_files(event));
        },
    },
});
