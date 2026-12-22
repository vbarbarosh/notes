// Virtual view over all note cards: renders notes incrementally (render_limit)
// and knows how to scroll a note into view. Everything else — props for the
// cards and listeners for their events — falls through via $attrs.

const NOTES_LIST_FIRST = 20;

app.component('notes-list', {
    inheritAttrs: false,
    props: {
        notes: {type: Array, required: true},
    },
    template: `
        <note-card v-for="note in visible_notes"
                   v-bind:key="(note.key || note.uid)"
                   v-bind:ref="card => note_refs[note.uid] = card"
                   v-bind:note="note"
                   v-bind="$attrs" />
    `,
    data: function () {
        return {
            note_refs: {},
            render_limit: NOTES_LIST_FIRST,
            // Rendered whatever the limit: the cards on the page at a restart.
            kept_uids: new Set(),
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
            if (index !== -1 && index >= this.render_limit) {
                this.render_limit = index + 1;
                await this.$nextTick();
            }
            this.note_elem(note_uid)?.scrollIntoView({behavior: 'smooth', block: 'center'});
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
