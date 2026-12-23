// Virtual view over all note cards: renders notes incrementally (render_limit)
// and knows how to scroll a note into view. Everything else — props for the
// cards and listeners for their events — falls through via $attrs.

const NOTES_LIST_FIRST = 20;
// So many cards before and after a note gone to have their real height: more than a window of them.
const NOTES_LIST_NEAR = 20;

app.component('notes-list', {
    inheritAttrs: false,
    props: {
        notes: {type: Array, required: true},
    },
    template: `
        <note-card v-for="note in visible_notes"
                   v-bind:key="(note.key || note.uid)"
                   v-bind:ref="card => note_refs[note.uid] = card"
                   v-bind:class="{'note-card-near': near_uids.has(note.uid)}"
                   v-bind:note="note"
                   v-bind="$attrs" />
    `,
    data: function () {
        return {
            note_refs: {},
            render_limit: NOTES_LIST_FIRST,
            // Rendered whatever the limit: the cards on the page at a restart.
            kept_uids: new Set(),
            near_uids: new Set(),
        };
    },
    computed: {
        visible_notes: function () {
            return this.notes.filter((v, i) => (i < this.render_limit) || this.kept_uids.has(v.uid));
        },
    },
    methods: {
        note_elem: function (note_uid) {
            return this.note_refs[note_uid]?.$el;
        },
        scroll_to: async function (note_uid) {
            const index = this.notes.findIndex(v => v.uid === note_uid);
            const end = index + NOTES_LIST_NEAR + 1;
            // A card out of the window counts at an estimated height: the way to the note would
            // end beside it.
            this.near_uids = new Set(this.notes.slice(Math.max(0, index - NOTES_LIST_NEAR), end).map(v => v.uid));
            this.render_limit = Math.max(this.render_limit, end);
            await this.$nextTick();
            const elem = this.note_elem(note_uid);
            if (!elem) {
                return;
            }
            const is_near = Math.abs(elem.getBoundingClientRect().top) < window.innerHeight;
            elem.scrollIntoView({behavior: is_near ? 'smooth' : 'instant', block: 'center'});
        },
        // The caret alone: the way to the note is scroll_to.
        focus_editor: function (note_uid) {
            this.note_refs[note_uid]?.focus_editor({preventScroll: true});
        },
        // For a list about to grow by many notes: its top comes at once and the
        // rest in steps, and no card on the page is built anew.
        restart: function () {
            this.kept_uids = new Set(this.visible_notes.map(v => v.uid));
            this.render_limit = NOTES_LIST_FIRST;
            this.ramp_up();
        },
        ramp_up: async function () {
            // Let the first render_limit cards paint before mounting the rest,
            // in idle chunks to keep the page responsive.
            await this.$nextTick();
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            const _this = this;
            const has_idle_callback = !!window.requestIdleCallback;
            idle(step);
            function idle(fn) {
                if (has_idle_callback) {
                    window.requestIdleCallback(fn);
                }
                else {
                    setTimeout(fn, 50);
                }
            }
            function step() {
                if (_this.render_limit >= _this.notes.length) {
                    _this.render_limit = Infinity;
                    return;
                }
                _this.render_limit += 50;
                idle(step);
            }
        },
    },
});
