// Records the screen, a window or a tab for the note being written. The
// browser's picker gives the picture, the stage shows it live to draw on, over
// the notes or in a window floating above all others. The composer presses its
// button through press(); like the voice, a recording leaves by `recorded` or,
// thrown away, by `discarded`, as a file both times.
//
// A whole screen has the stage in its own picture, so it is not shown live:
// Draw freezes its last picture, in the file too, until Done.

// Shorter than this is a slip of the hand, not a recording.
const SCREEN_MIN_SECONDS = 1;
const SCREEN_SHORT_TEXT = 'Nothing was recorded: it stopped within the first second.';
const SCREEN_EMPTY_TEXT = 'Nothing was recorded: no picture came.';
const SCREEN_WAITING_HINT = 'Waiting for the picture';
// The floating window: the picture's longest side, and the height of the bars.
const SCREEN_FLOAT_SIDE = 720;
const SCREEN_FLOAT_BARS = 104;
const SCREEN_FLOAT_TOOLS = {width: 640, height: 60};
// The browser takes its time to make the floating window small again; till then
// it stands in the picture of the screen.
const SCREEN_THAW_MS = 400;

app.component('screen-recorder', {
    emits: ['change', 'recorded', 'discarded', 'interrupted'],
    template: `
        <transition name="notes-new-fold">
            <div v-if="((state === 'failed') || is_away)" class="notes-new-fold">
                <div>
                    <div class="note-recorder">
                        <note-recorder-failure
                            v-if="(state === 'failed')"
                            v-on:try-again="click_try_again"
                            v-on:close="click_close"
                            v-bind:text="failure" />
                        <div v-else class="note-recorder-bar">
                            <span v-bind:class="['note-recorder-dot', state]" />
                            <span class="note-recorder-time" role="timer">{{ time }}</span>
                            <div class="note-recorder-text">Recording in the floating window.</div>
                            <div class="note-recorder-buttons">
                                <button v-on:click="click_bring_back" class="note-recorder-button" type="button">Bring back</button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </transition>
        <teleport v-bind:to="stage_target">
            <transition name="screen-stage">
                <div
                    v-if="is_running"
                    v-on:keydown="keydown_stage"
                    v-on:wheel.prevent
                    v-bind:class="['screen-stage', {floating: is_floating}]"
                    ref="stage"
                    role="dialog"
                    aria-label="Screen recording"
                    tabindex="-1">
                    <div class="screen-bar">
                        <div class="screen-group">
                            <span class="screen-time">
                                <i v-if="is_paused" class="ti ti-player-pause" aria-hidden="true" />
                                <span v-else class="screen-dot" />
                                {{ time }}
                            </span>
                            <button
                                v-on:click="click_voice"
                                v-bind:disabled="(voice === 'asking')"
                                v-bind:class="['screen-button', 'voice', voice]"
                                v-bind:title="voice_hint"
                                v-bind:aria-label="voice_hint"
                                type="button">
                                <i v-bind:class="['ti', (voice === 'on' ? 'ti-microphone' : 'ti-microphone-off')]" aria-hidden="true" />
                                <span class="screen-label">{{ voice_label }}</span>
                            </button>
                            <button
                                v-if="is_monitor"
                                v-on:click="click_draw"
                                v-bind:class="['screen-button', 'draw', {active: is_frozen}]"
                                v-bind:title="(is_frozen ? 'Go on with the live screen' : 'Freeze the screen and draw on it')"
                                v-bind:aria-label="(is_frozen ? 'Done' : 'Draw')"
                                type="button">
                                <i v-bind:class="['ti', (is_frozen ? 'ti-check' : 'ti-pencil')]" aria-hidden="true" />
                                <span class="screen-label key">{{ is_frozen ? 'Done' : 'Draw' }}</span>
                            </button>
                        </div>
                        <span v-bind:title="stage_text" class="screen-text" role="status">{{ stage_text }}</span>
                        <div class="screen-group">
                            <button
                                v-if="can_float"
                                v-on:click="click_float"
                                v-bind:disabled="is_waiting"
                                v-bind:title="float_hint"
                                v-bind:aria-label="(is_floating ? 'Bring back' : 'Float')"
                                class="screen-button"
                                type="button">
                                <i v-bind:class="['ti', (is_floating ? 'ti-picture-in-picture-off' : 'ti-picture-in-picture-on')]" aria-hidden="true" />
                                <span class="screen-label">{{ is_floating ? 'Bring back' : 'Float' }}</span>
                            </button>
                            <button
                                v-on:click="click_pause"
                                v-bind:disabled="is_waiting"
                                v-bind:aria-label="(is_paused ? 'Resume' : 'Pause')"
                                v-bind:title="pause_hint"
                                class="screen-button pause"
                                type="button">
                                <i v-bind:class="['ti', (is_paused ? 'ti-player-record' : 'ti-player-pause')]" aria-hidden="true" />
                                <span class="screen-label">{{ is_paused ? 'Resume' : 'Pause' }}</span>
                            </button>
                            <button
                                v-on:click="click_stop"
                                class="screen-button record"
                                type="button"
                                aria-label="Stop"
                                title="Stop, and keep the recording for this note">
                                <i class="ti ti-player-stop" aria-hidden="true" />
                                <span class="screen-label key">Stop</span>
                            </button>
                            <button
                                v-on:click="click_send"
                                class="screen-button send"
                                type="button"
                                aria-label="Send"
                                title="Stop, and send the note at once">
                                <i class="ti ti-send" aria-hidden="true" />
                                <span class="screen-label key">Send</span>
                            </button>
                            <button
                                v-on:click="click_discard"
                                class="screen-button"
                                type="button"
                                aria-label="Discard"
                                title="Stop, and throw the recording away">
                                <i class="ti ti-trash" aria-hidden="true" />
                                <span class="screen-label">Discard</span>
                            </button>
                        </div>
                    </div>
                    <div v-if="(is_drawable || !is_floating)" class="screen-middle">
                        <div v-show="is_drawable" v-bind:style="picture_style" class="screen-picture">
                            <video v-show="!is_monitor" ref="video" class="screen-layer" muted playsinline />
                            <canvas v-show="is_monitor" ref="still" class="screen-layer" />
                            <canvas
                                v-on:pointerdown="pointer_down"
                                v-on:pointermove="pointer_move"
                                v-on:pointerup="pointer_end"
                                v-on:pointercancel="pointer_end"
                                ref="marks"
                                class="screen-layer drawing" />
                        </div>
                        <p v-if="is_waiting" class="screen-waiting">
                            Waiting for the picture. A minimized window gives none until it is opened.
                        </p>
                        <div v-if="(is_monitor && !is_frozen)" class="screen-monitor">
                            <i class="ti ti-device-desktop" aria-hidden="true" />
                            <p class="screen-monitor-title">Your whole screen is being recorded.</p>
                            <p>
                                A live picture of it would show itself here. Draw freezes the screen,
                                in the recording too, and takes your marks until you press Done.
                            </p>
                            <p v-if="can_float">Float keeps these buttons above the window you show.</p>
                            <p v-else>To draw on another window while you work in it, share that window or a tab.</p>
                        </div>
                    </div>
                    <div v-if="is_drawable" class="screen-bar tools">
                        <button
                            v-for="option in tool_options"
                            v-on:click="click_tool(option)"
                            v-bind:key="option.value"
                            v-bind:aria-pressed="(option.value === tool)"
                            v-bind:aria-label="option.label"
                            v-bind:title="option.label"
                            v-bind:class="['screen-button', {active: option.value === tool}]"
                            type="button">
                            <i v-bind:class="['ti', option.icon]" aria-hidden="true" />
                            <span class="screen-label">{{ option.label }}</span>
                        </button>
                        <span class="screen-colors">
                            <button
                                v-for="option in color_options"
                                v-on:click="click_color(option)"
                                v-bind:key="option.value"
                                v-bind:aria-pressed="(option.value === color)"
                                v-bind:aria-label="option.label"
                                v-bind:title="option.label"
                                v-bind:style="{backgroundColor: option.value}"
                                v-bind:class="['screen-color', {active: option.value === color}]"
                                type="button" />
                        </span>
                        <button
                            v-on:click="click_undo"
                            v-bind:disabled="!can_undo"
                            v-bind:title="(can_undo ? 'Undo (Ctrl+Z)' : 'Nothing to undo')"
                            class="screen-button"
                            type="button"
                            aria-label="Undo">
                            <i class="ti ti-arrow-back-up" aria-hidden="true" />
                            <span class="screen-label">Undo</span>
                        </button>
                        <button
                            v-on:click="click_clear"
                            v-bind:disabled="!can_clear"
                            v-bind:title="(can_clear ? 'Remove every mark' : 'No marks to remove')"
                            class="screen-button"
                            type="button"
                            aria-label="Clear">
                            <i class="ti ti-eraser" aria-hidden="true" />
                            <span class="screen-label">Clear</span>
                        </button>
                    </div>
                </div>
            </transition>
        </teleport>
    `,
    data: function () {
        return {
            // idle | opening | waiting | recording | paused | finishing | failed
            state: 'idle',
            is_monitor: false,
            is_frozen: false,
            is_floating: false,
            stage_target: 'body',
            stage_text: '',
            picture: {width: 0, height: 0},
            seconds: 0,
            // asking, on, muted, off
            voice: 'asking',
            tool: MARK_TOOLS[0].value,
            color: MARK_COLORS[0].value,
            steps: Vue.markRaw(mark_steps_begin()),
            failure: '',
            tool_options: MARK_TOOLS,
            color_options: MARK_COLORS,
        };
    },
    computed: {
        status: function () {
            return {state: this.state, kind: 'screen'};
        },
        is_running: function () {
            return ['waiting', 'recording', 'paused'].includes(this.state);
        },
        is_waiting: function () {
            return this.state === 'waiting';
        },
        is_paused: function () {
            return this.state === 'paused';
        },
        is_away: function () {
            return this.is_running && this.is_floating;
        },
        is_drawable: function () {
            return !!this.picture.width && (!this.is_monitor || this.is_frozen);
        },
        can_float: function () {
            return !!window.documentPictureInPicture;
        },
        can_undo: function () {
            return this.steps.length > 1;
        },
        can_clear: function () {
            return marks_of_steps(this.steps).length > 0;
        },
        time: function () {
            return format_audio_duration(this.seconds);
        },
        voice_label: function () {
            switch (this.voice) {
            case 'on':
                return 'Voice on';
            case 'muted':
                return 'Muted';
            case 'off':
                return 'No voice';
            default:
                return 'Voice';
            }
        },
        voice_hint: function () {
            switch (this.voice) {
            case 'on':
                return 'Mute the microphone';
            case 'muted':
                return 'Unmute the microphone';
            case 'off':
                return 'Try the microphone again';
            default:
                return 'Waiting for the microphone';
            }
        },
        float_hint: function () {
            if (this.is_waiting) {
                return SCREEN_WAITING_HINT;
            }
            return this.is_floating ? 'Bring the picture back into the notes' : 'Keep it above the other windows';
        },
        pause_hint: function () {
            if (this.is_waiting) {
                return SCREEN_WAITING_HINT;
            }
            return this.is_paused ? 'Go on recording' : 'Pause the recording';
        },
        // As large as the stage holds it, in its own proportions.
        picture_style: function () {
            const {width, height} = this.picture;
            if (!width) {
                return {};
            }
            return {
                width: `min(100cqw, calc(100cqh*${width/height}))`,
                aspectRatio: `${width}/${height}`,
            };
        },
    },
    watch: {
        status: function () {
            this.$emit('change', this.status);
        },
    },
    methods: {
        // The button of the composer: its second press ends what the first began.
        press: async function () {
            if (!['idle', 'failed'].includes(this.state)) {
                await this.finish('keep');
                return;
            }
            await this.open();
        },
        // The browser opens its picker only within a click.
        open: async function () {
            const picked = screen_pick();
            this.picked = picked;
            this.state = 'opening';

            let stream = null;
            try {
                stream = await picked;
                if (this.picked === picked) {
                    this.record(stream);
                    return;
                }
            }
            catch (error) {
                if (this.picked === picked) {
                    this.picked_nothing(error);
                }
            }
            // Nobody waits for this picture any more.
            if (stream) {
                tracks_stop(stream);
            }
        },
        picked_nothing: function (error) {
            if (is_pick_cancelled(error)) {
                this.close();
                return;
            }
            this.fail(recording_error_text(error, 'screen'));
        },
        close: function () {
            this.picked = null;
            this.state = 'idle';
        },
        fail: function (failure) {
            this.failure = failure;
            this.state = 'failed';
        },
        record: function (stream) {
            this.stream = stream;
            this.capture = screen_capture(stream, {
                picture: this.picture_put,
                tick: this.refresh_seconds,
                still: this.still_put,
                end: this.end,
                give_up: this.give_up,
            });
            this.state = 'waiting';
            this.seconds = 0;
            this.stage_text = '';
            this.is_monitor = false;
            this.is_frozen = false;
            this.picture = {width: 0, height: 0};
            this.steps = Vue.markRaw(mark_steps_begin());
            this.voice_open();
        },
        refresh_seconds: function () {
            this.seconds = Math.floor(this.capture.seconds());
        },
        // The first picture begins the recording; a later one tells that the
        // shared window got another size.
        picture_put: async function (picture) {
            this.picture = picture;
            const is_first = this.is_waiting;
            if (is_first) {
                this.state = 'recording';
                this.is_monitor = is_whole_screen(this.stream, picture);
            }
            await this.$nextTick();
            if (is_first && this.is_running) {
                this.$refs.stage.focus();
                this.video_play();
                this.view_bind();
            }
            this.refresh_marks();
        },
        still_put: async function (image) {
            this.is_frozen = true;
            await this.$nextTick();
            const canvas = this.$refs.still;
            if (!canvas) {
                return;
            }
            canvas.width = image.width;
            canvas.height = image.height;
            canvas.getContext('2d').drawImage(image, 0, 0);
            this.refresh_marks();
        },
        // The sharing was stopped in the browser's own bar, or the shared tab
        // or window is closed: the same end as Stop.
        end: function () {
            this.finish('keep');
        },
        // The browser broke off, for example when its encoder failed.
        give_up: async function (error) {
            await this.finish('keep');
            if (this.state === 'failed') {
                this.fail(`Nothing was recorded: ${error.message}`);
            }
            else {
                this.$emit('interrupted', 'The browser stopped the recording. What was recorded until then is kept.');
            }
        },
        // The outcome says where the recording goes: keep, send or discard.
        // Resolves once the file has left and the screen is let go.
        finish: async function (outcome) {
            if (this.is_running) {
                this.finished = this.hand_over(outcome);
            }
            if (this.state === 'finishing') {
                await this.finished;
                return;
            }
            this.close();
        },
        hand_over: async function (outcome) {
            const seconds = this.capture.seconds();
            // The last picture stays while the stage goes: a stopped one is black.
            this.$refs.video?.pause();
            this.state = 'finishing';
            this.float_close();
            this.view_bind();
            const file = await this.capture.stop();
            this.live = null;
            const recording = {file, kind: 'video', seconds};
            const is_empty = !file || (seconds < SCREEN_MIN_SECONDS);
            if (is_empty && (outcome !== 'discard')) {
                this.fail(file ? SCREEN_SHORT_TEXT : SCREEN_EMPTY_TEXT);
                return;
            }
            this.state = 'idle';
            if (outcome !== 'discard') {
                this.$emit('recorded', {...recording, is_sent: (outcome === 'send')});
            }
            else if (!is_empty) {
                this.$emit('discarded', recording);
            }
        },

        // The microphone comes into a recording that runs already, or not at all.
        voice_open: async function () {
            const capture = this.capture;

            let error_text = '';
            this.voice = 'asking';
            this.stage_text = '';
            try {
                await capture.voice_open(this.voice_lost);
            }
            catch (error) {
                error_text = `Recording without voice. ${recording_error_text(error, 'microphone')}`;
            }
            // The question may be answered when another recording runs already.
            if (capture === this.capture) {
                this.voice = error_text ? 'off' : 'on';
                this.stage_text = error_text;
            }
        },
        voice_lost: function () {
            this.voice = 'off';
            this.stage_text = 'The microphone is gone: recording goes on without voice.';
        },

        // The stage moves between the page and the floating window as it is; a
        // video stops on the way, and the marks are drawn anew for the size.
        stage_move: async function (target) {
            this.stage_target = target;
            this.is_floating = (target !== 'body');
            await this.$nextTick();
            if (this.is_running) {
                this.view_bind();
                this.video_play();
                this.refresh_marks();
            }
        },
        float_open: async function () {
            const view = await documentPictureInPicture.requestWindow(this.float_size());
            // The recording may have ended before the window came.
            if (!this.is_running) {
                view.close();
                return;
            }
            view_dress(view);
            view.addEventListener('pagehide', () => this.float_closed(view));
            this.float_view = view;
            await this.stage_move(view.document.body);
        },
        // The browser closes the window before when another one is opened.
        float_closed: function (view) {
            if (this.float_view === view) {
                this.float_view = null;
                this.stage_move('body');
            }
        },
        float_close: function () {
            if (this.float_view) {
                this.float_view.close();
            }
        },
        notes_focus: function () {
            if (this.is_floating) {
                window.focus();
            }
        },
        float_size: function () {
            if (this.is_monitor && !this.is_frozen) {
                return SCREEN_FLOAT_TOOLS;
            }
            const scale = SCREEN_FLOAT_SIDE/Math.max(this.picture.width, this.picture.height);
            return {
                width: Math.max(SCREEN_FLOAT_TOOLS.width, Math.round(this.picture.width*scale)),
                height: Math.round(this.picture.height*scale) + SCREEN_FLOAT_BARS,
            };
        },
        theme_put: function () {
            if (this.float_view) {
                view_theme_put(this.float_view);
            }
        },
        // The window the stage is in now; its size decides that of the marks.
        view_bind: function () {
            if (this.view) {
                this.view.removeEventListener('resize', this.refresh_marks);
            }
            this.view = this.is_running ? this.$refs.stage.ownerDocument.defaultView : null;
            if (this.view) {
                this.view.addEventListener('resize', this.refresh_marks);
            }
        },
        video_play: function () {
            if (this.is_monitor) {
                return;
            }
            const video = this.$refs.video;
            if (!video.srcObject) {
                video.srcObject = new MediaStream(this.stream.getVideoTracks());
            }
            // Refused when the stage moves on before the video starts.
            video.play().catch(() => {});
        },

        point_from_event: function (event) {
            const rect = this.$refs.marks.getBoundingClientRect();
            const scale = this.picture.width/rect.width;
            return [(event.clientX - rect.left)*scale, (event.clientY - rect.top)*scale];
        },
        pointer_down: function (event) {
            if ((event.button !== 0) || this.live) {
                return;
            }
            this.$refs.marks.setPointerCapture(event.pointerId);
            this.pointer_id = event.pointerId;
            this.live = mark_begin(this.tool, this.color, mark_width_from_picture(this.picture), this.point_from_event(event));
            this.live_put();
        },
        pointer_move: function (event) {
            if (!this.live || (event.pointerId !== this.pointer_id)) {
                return;
            }
            // A quick hand gives several points between two frames.
            const passed = event.getCoalescedEvents ? event.getCoalescedEvents() : [];
            for (const item of (passed.length ? passed : [event])) {
                mark_move(this.live, this.point_from_event(item));
            }
            this.live_put();
        },
        pointer_end: function (event) {
            if (!this.live || (event.pointerId !== this.pointer_id)) {
                return;
            }
            const mark = this.live;
            this.live = null;
            this.steps_put(is_mark_seen(mark) ? mark_steps_add(this.steps, mark) : this.steps);
        },
        // The mark goes to the file while it is still being drawn.
        live_put: function () {
            this.capture.live_put(this.live);
            this.refresh_marks();
        },
        steps_put: function (steps) {
            this.steps = Vue.markRaw(steps);
            this.capture.marks_put(marks_of_steps(steps), this.live);
            this.refresh_marks();
        },
        refresh_marks: function () {
            const canvas = this.$refs.marks;
            if (!canvas || !canvas.clientWidth) {
                return;
            }
            const ratio = canvas.ownerDocument.defaultView.devicePixelRatio;
            const width = Math.round(canvas.clientWidth*ratio);
            const height = Math.round(canvas.clientHeight*ratio);
            if ((canvas.width !== width) || (canvas.height !== height)) {
                canvas.width = width;
                canvas.height = height;
            }
            const ctx = canvas.getContext('2d');
            const scale = width/this.picture.width;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, width, height);
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            marks_draw(ctx, marks_of_steps(this.steps));
            if (this.live) {
                marks_draw(ctx, [this.live]);
            }
        },

        keydown_stage: function (event) {
            event.stopPropagation();
            if ((event.ctrlKey || event.metaKey) && !event.shiftKey && is_key_z(event)) {
                event.preventDefault();
                this.click_undo();
            }
        },
        click_voice: async function () {
            if (this.voice === 'off') {
                await this.voice_open();
                return;
            }
            const is_muted = (this.voice === 'on');
            this.capture.voice_mute(is_muted);
            this.voice = is_muted ? 'muted' : 'on';
        },
        click_draw: function () {
            const view = this.float_view;
            if (!this.is_frozen) {
                this.capture.freeze();
                if (view) {
                    // As large as the browser lets a page ask: half of the screen.
                    view.resizeTo(screen.availWidth, screen.availHeight);
                }
                return;
            }
            this.is_frozen = false;
            this.live = null;
            this.steps_put(mark_steps_begin());
            if (!view) {
                this.capture.thaw();
                return;
            }
            const frame_width = view.outerWidth - view.innerWidth;
            const frame_height = view.outerHeight - view.innerHeight;
            view.resizeTo(SCREEN_FLOAT_TOOLS.width + frame_width, SCREEN_FLOAT_TOOLS.height + frame_height);
            setTimeout(this.capture.thaw, SCREEN_THAW_MS);
        },
        click_float: async function () {
            if (this.is_floating) {
                this.float_close();
                return;
            }
            try {
                await this.float_open();
            }
            catch (error) {
                this.stage_text = `The floating window did not open: ${error.message}`;
            }
        },
        click_pause: function () {
            if (this.is_paused) {
                this.capture.resume();
                this.state = 'recording';
                return;
            }
            this.capture.pause();
            this.state = 'paused';
        },
        // What becomes of the recording is seen in the tab of the notes.
        click_stop: function () {
            this.notes_focus();
            this.finish('keep');
        },
        click_send: function () {
            this.notes_focus();
            this.finish('send');
        },
        click_discard: function () {
            this.notes_focus();
            this.finish('discard');
        },
        click_tool: function (option) {
            this.tool = option.value;
        },
        click_color: function (option) {
            this.color = option.value;
        },
        click_undo: function () {
            this.steps_put(mark_steps_undo(this.steps));
        },
        click_clear: function () {
            this.steps_put(mark_steps_clear(this.steps));
        },
        click_bring_back: function () {
            this.float_close();
        },
        click_try_again: function () {
            this.open();
        },
        click_close: function () {
            this.close();
        },
    },
    created: function () {
        this.picked = null;
        this.capture = null;
        this.finished = null;
        this.live = null;
        this.float_view = null;
        this.view = null;
    },
    mounted: function () {
        document.addEventListener('theme-change', this.theme_put);
    },
    unmounted: function () {
        document.removeEventListener('theme-change', this.theme_put);
        this.finish('discard');
    },
});

/**
 * The picker was closed without a choice. A screen that the system itself
 * keeps from the browser comes with the same name, and that one is worth a word.
 */
function is_pick_cancelled(error)
{
    return (error.name === 'NotAllowedError') && !/system/i.test(error.message);
}

/**
 * Z by its letter, wherever the layout has it; where the letters are not Latin,
 * by the place of the key.
 */
function is_key_z(event)
{
    if (/^[a-z]$/i.test(event.key)) {
        return event.key.toLowerCase() === 'z';
    }
    return event.code === 'KeyZ';
}

/**
 * Gives an empty window of the browser the styles and the theme of this page.
 */
function view_dress(view)
{
    for (const sheet of document.styleSheets) {
        view.document.head.append(style_from_sheet(sheet));
    }
    view.document.documentElement.lang = document.documentElement.lang;
    view.document.body.className = 'screen-float';
    view_theme_put(view);
}

function view_theme_put(view)
{
    view.document.documentElement.dataset.theme = document.documentElement.dataset.theme;
}

/**
 * The rules themselves, so that the window opens dressed; the browser hides
 * those of another host, and they are loaded again.
 */
function style_from_sheet(sheet)
{
    try {
        const style = document.createElement('style');
        style.textContent = [...sheet.cssRules].map(v => v.cssText).join('\n');
        return style;
    }
    catch {
        return sheet.ownerNode.cloneNode();
    }
}

css`
    .screen-float {
        margin: 0;
        overflow: hidden;
    }

    /* Over the composer's panel (510 in a small window) and under the theme
       switch (600), which stays in reach. */
    .screen-stage {
        container-type: inline-size;
        position: fixed;
        inset: 0;
        z-index: 550;
        display: flex;
        flex-direction: column;
        gap: 10px;
        box-sizing: border-box;
        padding: 10px 12px;
        background: var(--color-bg);
        color: var(--color-text);
        font-family: system-ui, sans-serif;
        font-size: 14px;
        line-height: 1.4;
        outline: none;
    }

    .screen-stage-enter-active,
    .screen-stage-leave-active {
        transition: opacity 0.15s;
    }

    .screen-stage-enter-from,
    .screen-stage-leave-to {
        opacity: 0;
    }

    .screen-bar {
        flex: none;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        min-height: 36px;
    }

    .screen-bar.tools {
        justify-content: center;
    }

    .screen-group {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
    }

    .screen-stage:not(.floating) .screen-bar:not(.tools) {
        padding-right: 44px;
    }

    .screen-time {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 86px;
        font-size: 16px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
    }

    .screen-time .ti,
    .screen-dot {
        flex: none;
        width: 14px;
    }

    .screen-time .ti {
        color: var(--color-text-2);
        font-size: 14px;
    }

    .screen-dot {
        height: 14px;
        border-radius: 50%;
        background: var(--color-record);
    }

    .screen-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 36px;
        margin: 0;
        padding: 0 11px;
        border: 1px solid var(--color-line);
        border-radius: 8px;
        background: var(--color-surface);
        color: var(--color-text-ink);
        font: inherit;
        white-space: nowrap;
        cursor: pointer;
        transition: background 0.14s, border-color 0.14s, color 0.14s, opacity 0.14s;
    }

    .screen-button .ti {
        font-size: 18px;
    }

    .screen-button:hover {
        background: var(--color-button);
    }

    .screen-button:focus-visible,
    .screen-color:focus-visible {
        outline: 2px solid var(--color-focus);
        outline-offset: 2px;
    }

    .screen-button:disabled {
        opacity: 0.45;
        cursor: default;
    }

    .screen-button.active {
        border-color: var(--color-focus);
        background: var(--color-select-strong);
        color: var(--color-select-ink);
    }

    /* As wide as the longest of its words: the row stands still. */
    .screen-button.voice {
        min-width: 108px;
    }

    .screen-button.voice.muted,
    .screen-button.voice.off {
        border-color: var(--color-tint-red-line);
        background: var(--color-tint-red-bg);
        color: var(--color-tint-red-fg);
    }

    .screen-button.draw {
        min-width: 86px;
    }

    .screen-button.pause {
        min-width: 104px;
    }

    .screen-button.record {
        border-color: var(--color-tint-red-line);
        background: var(--color-tint-red-bg);
        color: var(--color-tint-red-fg);
    }

    .screen-button.record:hover {
        background: var(--color-tint-red-line);
    }

    .screen-button.send {
        border-color: var(--color-accent);
        background: var(--color-accent);
        color: var(--color-on-fill);
    }

    .screen-button.send:hover {
        background: var(--color-focus);
    }

    .screen-text {
        flex: 1 1 0;
        min-width: 0;
        max-height: 36px;
        overflow: hidden;
        color: var(--color-tint-red-fg);
        font-size: 13px;
        line-height: 18px;
    }

    .screen-middle {
        container-type: size;
        flex: 1 1 0;
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 0;
    }

    .screen-picture {
        position: relative;
        flex: none;
        overflow: hidden;
        box-shadow: 0 0 0 1px var(--color-line-strong);
    }

    .screen-layer {
        position: absolute;
        inset: 0;
        display: block;
        width: 100%;
        height: 100%;
    }

    .screen-layer.drawing {
        cursor: crosshair;
        touch-action: none;
    }

    /* Not worth a word when the picture is there at once. */
    .screen-waiting {
        max-width: 460px;
        margin: 0;
        color: var(--color-text-2);
        text-align: center;
        animation: screen-fade-in 0.15s 0.8s backwards;
    }

    .screen-picture,
    .screen-monitor,
    .screen-bar.tools {
        animation: screen-fade-in 0.15s;
    }

    @keyframes screen-fade-in {
        from {
            opacity: 0;
        }
    }

    .screen-monitor {
        max-width: 460px;
        color: var(--color-text-2);
        text-align: center;
    }

    .screen-monitor .ti {
        font-size: 44px;
    }

    .screen-monitor p {
        margin: 10px 0 0;
    }

    .screen-monitor-title {
        color: var(--color-text);
        font-size: 18px;
        font-weight: 600;
    }

    .screen-colors {
        display: inline-flex;
        gap: 8px;
        margin: 0 8px;
    }

    .screen-color {
        width: 24px;
        height: 24px;
        margin: 0;
        padding: 0;
        border: 1px solid var(--color-line-strong);
        border-radius: 50%;
        cursor: pointer;
        transition: box-shadow 0.14s;
    }

    .screen-color.active {
        box-shadow: 0 0 0 2px var(--color-bg), 0 0 0 4px var(--color-focus);
    }

    /* What is pressed at the end keeps its word longest. */
    @container (max-width: 900px) {
        .screen-label:not(.key) {
            display: none;
        }

        .screen-button.voice,
        .screen-button.pause {
            min-width: 0;
        }

        /* A line of its own; a window too small for it keeps the red button. */
        .screen-text:not(:empty) {
            order: 1;
            flex: 1 0 100%;
            max-height: none;
        }
    }

    /* The buttons of a floating window without a picture stay in its one row. */
    @container (max-width: 580px) {
        .screen-label.key {
            display: none;
        }

        .screen-button.draw {
            min-width: 0;
        }
    }

    @container (max-width: 400px) {
        .screen-text:not(:empty) {
            display: none;
        }
    }

    /* The floating window without a picture: one row, and no half of a second. */
    @media (max-height: 100px) {
        .screen-text:not(:empty) {
            display: none;
        }
    }
`;
