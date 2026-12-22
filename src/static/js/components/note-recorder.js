// Records a voice, or the camera with its microphone, for the note being
// written. The composer presses its buttons through press(kind); a recording
// leaves by `recorded` or, thrown away, by `discarded`, as a file both times.
// Every way out of here switches the device off.

const RECORDER_DEVICE_BY_KIND = {audio: 'microphone', video: 'camera'};
const RECORDER_FILE_BY_KIND = {audio: 'voice', video: 'camera'};
// The recorder hands over what it has once in this time, so an hour of video
// does not grow in the memory of the page.
const RECORDER_SLICE_MS = 1000;
// Shorter than this is a slip of the finger: its file holds no sound yet.
const RECORDER_MIN_MS = 500;
// A microphone in a quiet room still hums; one that gives less than this from
// the start is muted or not the one spoken into.
const RECORDER_SILENCE_VOLUME = 0.001;
const RECORDER_SILENCE_MS = 3000;
// One bar of the wave: how often it is added, how wide it is drawn.
const RECORDER_BAR_MS = 60;
const RECORDER_BAR_WIDTH = 3;
const RECORDER_BAR_GAP = 2;
const RECORDER_BARS_MAX = 400;

app.component('note-recorder', {
    emits: ['change', 'recorded', 'discarded', 'interrupted'],
    template: `
        <transition name="notes-new-fold">
            <div v-if="(state !== 'idle')" class="notes-new-fold">
                <div>
                    <div class="note-recorder">
                        <div v-if="(state === 'failed')" class="note-recorder-bar failed" role="alert">
                            <i class="ti ti-alert-triangle" aria-hidden="true" />
                            <div class="note-recorder-text">{{ failure }}</div>
                            <div class="note-recorder-buttons">
                                <button v-on:click="click_try_again" class="note-recorder-button" type="button">Try again</button>
                                <button v-on:click="click_close" class="note-recorder-button" type="button">Close</button>
                            </div>
                        </div>
                        <div v-else-if="(state === 'opening')" class="note-recorder-bar" role="status">
                            <span class="note-recorder-dot" />
                            <div class="note-recorder-text">{{ opening_text }}</div>
                            <div class="note-recorder-buttons">
                                <button v-on:click="click_cancel" class="note-recorder-button" type="button">Cancel</button>
                            </div>
                        </div>
                        <div v-else class="note-recorder-bar">
                            <span v-bind:class="['note-recorder-dot', state]" />
                            <span v-bind:aria-label="time_title" class="note-recorder-time" role="timer">{{ time_label }}</span>
                            <canvas ref="wave" v-bind:class="['note-recorder-wave', state]" aria-hidden="true" />
                            <div v-if="(state === 'ready')" class="note-recorder-buttons">
                                <button
                                    v-if="can_turn"
                                    v-on:click="click_turn"
                                    class="note-recorder-button"
                                    type="button"
                                    title="Turn to the other camera"
                                ><i class="ti ti-camera-rotate" aria-hidden="true" /><span>Turn</span></button>
                                <button
                                    v-on:click="click_record"
                                    class="note-recorder-button record"
                                    type="button"
                                    title="Start recording"
                                ><i class="ti ti-player-record" aria-hidden="true" /><span>Record</span></button>
                                <button
                                    v-on:click="click_close"
                                    class="note-recorder-button"
                                    type="button"
                                    title="Close the camera"
                                ><i class="ti ti-x" aria-hidden="true" /><span>Close</span></button>
                            </div>
                            <div v-else class="note-recorder-buttons">
                                <button
                                    v-if="(state === 'paused')"
                                    v-on:click="click_resume"
                                    class="note-recorder-button pause"
                                    type="button"
                                    title="Go on recording"
                                ><i class="ti ti-player-record" aria-hidden="true" /><span>Resume</span></button>
                                <button
                                    v-else
                                    v-on:click="click_pause"
                                    class="note-recorder-button pause"
                                    type="button"
                                    title="Pause the recording"
                                ><i class="ti ti-player-pause" aria-hidden="true" /><span>Pause</span></button>
                                <button
                                    v-on:click="click_stop"
                                    class="note-recorder-button record"
                                    type="button"
                                    title="Stop, and keep the recording for this note"
                                ><i class="ti ti-player-stop" aria-hidden="true" /><span>Stop</span></button>
                                <button
                                    v-on:click="click_send"
                                    class="note-recorder-button send"
                                    type="button"
                                    title="Stop, and send the note at once"
                                ><i class="ti ti-send" aria-hidden="true" /><span>Send</span></button>
                                <button
                                    v-on:click="click_discard"
                                    class="note-recorder-button"
                                    type="button"
                                    title="Stop, and throw the recording away"
                                ><i class="ti ti-trash" aria-hidden="true" /><span>Discard</span></button>
                            </div>
                        </div>
                        <transition name="note-recorder-hint">
                            <div v-if="is_silent" class="note-recorder-hint" role="status">
                                <div>
                                    <div class="note-recorder-hint-text">No sound from the microphone so far. Is it muted?</div>
                                </div>
                            </div>
                        </transition>
                        <transition name="note-recorder-stage">
                            <div v-if="has_stage" class="note-recorder-stage">
                                <div class="note-recorder-picture">
                                    <video
                                        v-bind:class="{mirrored: (facing !== 'environment')}"
                                        ref="video"
                                        autoplay
                                        muted
                                        playsinline />
                                </div>
                            </div>
                        </transition>
                    </div>
                </div>
            </div>
        </transition>
    `,
    data: function () {
        return {
            // idle | opening | ready | recording | paused | finishing | failed
            state: 'idle',
            kind: null, // audio | video
            facing: 'user', // user | environment
            can_turn: false,
            seconds: 0,
            is_silent: false,
            failure: '',
        };
    },
    computed: {
        status: function () {
            return {state: this.state, kind: this.kind};
        },
        has_stage: function () {
            return this.kind === 'video' && this.state !== 'failed';
        },
        time_label: function () {
            return format_audio_duration(this.seconds);
        },
        time_title: function () {
            return (this.state === 'paused') ? `Paused at ${this.time_label}` : `Recorded ${this.time_label}`;
        },
        opening_text: function () {
            if (this.kind === 'video') {
                return 'Opening the camera and the microphone. If the browser asks, choose Allow.';
            }
            return 'Opening the microphone. If the browser asks, choose Allow.';
        },
    },
    watch: {
        status: function () {
            this.$emit('change', this.status);
        },
    },
    methods: {
        // One button of the composer. Its second press ends what the first one
        // began; the other button ends it too, and then opens its own device.
        press: async function (kind) {
            const is_running = !['idle', 'failed'].includes(this.state);
            const is_second_press = is_running && (this.kind === kind);
            if (is_running) {
                await this.finish('keep');
            }
            if (!is_second_press) {
                await this.open(kind, 'user');
            }
        },
        open: async function (kind, facing) {
            this.release();
            const session = recorder_session(kind);
            this.session = session;
            this.kind = kind;
            this.facing = facing;
            this.can_turn = false;
            this.seconds = 0;
            this.is_silent = false;
            this.state = 'opening';

            let stream;
            try {
                stream = await navigator.mediaDevices.getUserMedia(recorder_constraints(kind, facing));
            }
            catch (error) {
                const device = await recorder_device_from_error(error, kind);
                if (this.session === session) {
                    this.fail(recording_error_text(error, device));
                }
                return;
            }
            // Closed while the browser was still asking.
            if (this.session !== session) {
                recorder_stream_stop(stream);
                return;
            }

            session.stream = stream;
            for (const track of stream.getTracks()) {
                track.addEventListener('ended', () => this.interrupt(session));
            }
            recorder_listen(session);
            this.draw();
            if (kind === 'audio') {
                this.record();
                return;
            }
            this.$refs.video.srcObject = stream;
            this.state = 'ready';
            await this.refresh_cameras(session);
        },
        refresh_cameras: async function (session) {
            // Only a phone or a tablet says which way a camera looks.
            const facing = session.stream.getVideoTracks()[0].getSettings().facingMode;
            if (!facing) {
                return;
            }
            const devices = await navigator.mediaDevices.enumerateDevices();
            if (this.session === session) {
                this.facing = facing;
                this.can_turn = devices.filter(v => v.kind === 'videoinput').length > 1;
            }
        },
        record: function () {
            const session = this.session;
            try {
                session.recorder = new MediaRecorder(session.stream, {mimeType: recording_type(session.kind)});
                session.recorder.addEventListener('dataavailable', v => session.parts.push(v.data));
                session.recorder.addEventListener('stop', () => this.stopped(session));
                session.recorder.start(RECORDER_SLICE_MS);
            }
            catch (error) {
                this.fail(recording_error_text(error, RECORDER_DEVICE_BY_KIND[session.kind]));
                return;
            }
            session.started_at = new Date();
            session.time0 = performance.now();
            session.is_heard = false;
            session.levels = [];
            this.state = 'recording';
        },
        // The outcome says where the recording goes: keep, send or discard.
        // Resolves once the file has left and the device is off.
        finish: async function (outcome) {
            const session = this.session;
            if (this.state === 'finishing') {
                await session.finished;
                return;
            }
            if (!['recording', 'paused'].includes(this.state)) {
                this.close();
                return;
            }
            session.outcome = outcome;
            session.recorded_ms = this.elapsed_ms();
            this.state = 'finishing';
            // The recorder stops by itself when its device goes.
            if (session.recorder.state !== 'inactive') {
                session.recorder.stop();
            }
            await session.finished;
        },
        stopped: function (session) {
            if (this.session !== session) {
                return;
            }
            if (this.state !== 'finishing') {
                session.outcome = 'keep';
                session.recorded_ms = this.elapsed_ms();
                session.interruption = recorder_interruption_text(session);
            }
            const file = recording_file(session.parts, {
                name: RECORDER_FILE_BY_KIND[session.kind],
                type: session.recorder.mimeType,
                started_at: session.started_at,
            });
            const recording = {file, kind: session.kind, seconds: session.recorded_ms/1000};
            this.release();
            if (session.outcome === 'discard') {
                this.state = 'idle';
                this.$emit('discarded', recording);
            }
            else if ((session.recorded_ms < RECORDER_MIN_MS) || !file.size) {
                this.fail('Nothing was recorded: it stopped right after the start.');
            }
            else {
                this.state = 'idle';
                this.$emit('recorded', {...recording, is_sent: (session.outcome === 'send')});
                if (session.interruption) {
                    this.$emit('interrupted', session.interruption);
                }
            }
            session.resolve_finished();
        },
        // The device was pulled out, or its permission was taken back.
        interrupt: function (session) {
            if (this.session !== session) {
                return;
            }
            if (['recording', 'paused'].includes(this.state)) {
                session.interruption = recorder_interruption_text(session);
                this.finish('keep');
            }
            else if (this.state !== 'finishing') {
                this.fail('The camera or its microphone was disconnected. Connect it, then try again.');
            }
        },
        fail: function (failure) {
            this.release();
            this.failure = failure;
            this.is_silent = false;
            this.state = 'failed';
        },
        close: function () {
            this.release();
            this.is_silent = false;
            this.state = 'idle';
        },
        release: function () {
            const session = this.session;
            this.session = null;
            cancelAnimationFrame(this.frame);
            if (!session) {
                return;
            }
            if (session.stream) {
                recorder_stream_stop(session.stream);
            }
            if (session.context) {
                session.context.close();
            }
        },
        elapsed_ms: function () {
            const session = this.session;
            const running_ms = (session.time0 === null) ? 0 : performance.now() - session.time0;
            return session.paused_at_ms + running_ms;
        },
        tick: function () {
            if (this.state === 'recording') {
                this.seconds = Math.floor(this.elapsed_ms()/1000);
            }
        },
        draw: function () {
            const session = this.session;
            this.frame = requestAnimationFrame(this.draw);
            const now = performance.now();
            if (now - session.drawn_at < RECORDER_BAR_MS) {
                return;
            }
            session.drawn_at = now;
            if (['ready', 'recording'].includes(this.state)) {
                const volume = recorder_volume(session);
                session.is_heard = session.is_heard || (volume > RECORDER_SILENCE_VOLUME);
                session.levels = [...session.levels, Math.min(1, Math.sqrt(volume)*2)].slice(-RECORDER_BARS_MAX);
                this.is_silent = !session.is_heard && (session.time0 !== null) && (this.elapsed_ms() > RECORDER_SILENCE_MS);
            }
            if (this.$refs.wave) {
                recorder_wave_draw(this.$refs.wave, session.levels);
            }
        },
        click_try_again: function () {
            this.open(this.kind, this.facing);
        },
        click_close: function () {
            this.close();
        },
        click_cancel: function () {
            this.close();
        },
        click_turn: function () {
            this.open('video', (this.facing === 'environment') ? 'user' : 'environment');
        },
        click_record: function () {
            this.record();
        },
        click_pause: function () {
            const session = this.session;
            session.recorder.pause();
            session.paused_at_ms = this.elapsed_ms();
            session.time0 = null;
            this.state = 'paused';
        },
        click_resume: function () {
            const session = this.session;
            session.recorder.resume();
            session.time0 = performance.now();
            this.state = 'recording';
        },
        click_stop: function () {
            this.finish('keep');
        },
        click_send: function () {
            this.finish('send');
        },
        click_discard: function () {
            this.finish('discard');
        },
    },
    created: function () {
        this.session = null;
        this.frame = null;
        this.timer = setInterval(this.tick, 200);
    },
    unmounted: function () {
        clearInterval(this.timer);
        this.release();
    },
});

// What one opening of a device holds; a new opening gets a new one, so an
// answer that comes late finds that it is no longer awaited.
function recorder_session(kind)
{
    let resolve_finished;
    const finished = new Promise(v => resolve_finished = v);

    return {
        kind,
        stream: null,
        recorder: null,
        parts: [],
        context: null,
        analyser: null,
        samples: null,
        levels: [],
        is_heard: false,
        drawn_at: 0,
        outcome: null,
        interruption: null,
        finished,
        resolve_finished,
        // The time runs from time0, on top of what ran before the last pause.
        time0: null,
        paused_at_ms: 0,
        recorded_ms: 0,
        started_at: null,
    };
}

function recorder_constraints(kind, facing)
{
    if (kind === 'audio') {
        return {audio: true};
    }
    return {audio: true, video: {width: {ideal: 1280}, height: {ideal: 720}, facingMode: {ideal: facing}}};
}

// The camera opens together with the microphone, and the error does not say
// which of the two it is about.
async function recorder_device_from_error(error, kind)
{
    if (kind === 'audio') {
        return 'microphone';
    }
    try {
        if (error.name === 'NotFoundError') {
            const devices = await navigator.mediaDevices.enumerateDevices();
            return devices.some(v => v.kind === 'videoinput') ? 'microphone' : 'camera';
        }
        if (error.name === 'NotAllowedError') {
            const camera = await navigator.permissions.query({name: 'camera'});
            const microphone = await navigator.permissions.query({name: 'microphone'});
            return ((microphone.state === 'denied') && (camera.state !== 'denied')) ? 'microphone' : 'camera';
        }
    }
    catch {
        // Not every browser answers for its devices: the camera is named then.
    }
    return /audio/i.test(error.message) ? 'microphone' : 'camera';
}

// Why a recording ended without a press of Stop.
function recorder_interruption_text(session)
{
    const track = session.stream.getTracks().find(v => v.readyState === 'ended');
    if (!track) {
        return 'The browser stopped the recording. What was recorded until then is kept.';
    }
    const device = (track.kind === 'audio') ? 'microphone' : 'camera';
    return `The ${device} was disconnected or blocked. What was recorded until then is kept.`;
}

function recorder_stream_stop(stream)
{
    for (const track of stream.getTracks()) {
        track.stop();
    }
}

function recorder_listen(session)
{
    session.context = new AudioContext();
    session.analyser = session.context.createAnalyser();
    session.samples = new Float32Array(session.analyser.fftSize);
    session.context.createMediaStreamSource(session.stream).connect(session.analyser);
}

function recorder_volume(session)
{
    session.analyser.getFloatTimeDomainData(session.samples);
    let sum = 0;
    for (const sample of session.samples) {
        sum += sample*sample;
    }
    return Math.sqrt(sum/session.samples.length);
}

// The last seconds as bars, the newest at the right, in the text color.
function recorder_wave_draw(canvas, levels)
{
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const scale = window.devicePixelRatio;
    canvas.width = Math.round(width*scale);
    canvas.height = Math.round(height*scale);
    const c = canvas.getContext('2d');
    c.scale(scale, scale);
    c.fillStyle = getComputedStyle(canvas).color;
    const count = Math.floor(width/(RECORDER_BAR_WIDTH + RECORDER_BAR_GAP));
    for (let i = 0; i < count; ++i) {
        const level = levels[levels.length - 1 - i] || 0;
        const bar_height = Math.max(2, level*height);
        const x = width - RECORDER_BAR_WIDTH - i*(RECORDER_BAR_WIDTH + RECORDER_BAR_GAP);
        c.beginPath();
        c.roundRect(x, (height - bar_height)/2, RECORDER_BAR_WIDTH, bar_height, RECORDER_BAR_WIDTH/2);
        c.fill();
    }
}

css`
    .note-recorder {
        container-type: inline-size;
        border: 1px solid var(--color-line);
        border-radius: 8px;
        background: var(--color-surface);
        overflow: hidden;
    }

    /* The picture opens and closes through every height between: its row of the
       grid grows from nothing to the height of what is inside. */
    .note-recorder-stage {
        display: grid;
        grid-template-rows: 1fr;
        transition: grid-template-rows 0.22s ease;
    }

    .note-recorder-stage-enter-from,
    .note-recorder-stage-leave-to {
        grid-template-rows: 0fr;
    }

    .note-recorder-picture {
        min-height: 0;
        overflow: hidden;
        background: var(--color-stage);
    }

    .note-recorder-picture video {
        display: block;
        width: 100%;
        height: min(300px, 36vh);
        object-fit: contain;
    }

    .note-recorder-picture video.mirrored {
        transform: scaleX(-1);
    }

    .note-recorder-bar {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 52px;
        padding: 6px 8px 6px 14px;
        box-sizing: border-box;
    }

    .note-recorder-bar.failed {
        background: var(--color-tint-red-bg);
        color: var(--color-tint-red-fg);
    }

    .note-recorder-text {
        flex: 1 1 auto;
        min-width: 0;
        font-size: 0.92rem;
        line-height: 1.35;
    }

    .note-recorder-dot {
        flex: none;
        width: 10px;
        height: 10px;
        border: 2px solid var(--color-icon-muted);
        border-radius: 50%;
        box-sizing: border-box;
    }

    .note-recorder-dot.recording,
    .note-recorder-dot.finishing {
        border-color: var(--color-record);
        background: var(--color-record);
        animation: note-recorder-dot 1.4s ease-in-out infinite;
    }

    .note-recorder-dot.paused {
        border-color: var(--color-record);
    }

    @keyframes note-recorder-dot {
        50% {
            opacity: 0.35;
        }
    }

    /* As wide as 0:00:00 from the start, so nothing moves when the hour comes. */
    .note-recorder-time {
        flex: none;
        min-width: 7ch;
        color: var(--color-text);
        font-size: 0.95rem;
        font-variant-numeric: tabular-nums;
        font-weight: 600;
    }

    .note-recorder-wave {
        flex: 1 1 0;
        width: 0;
        min-width: 0;
        height: 30px;
        color: var(--color-icon-muted);
        transition: color 0.2s;
    }

    .note-recorder-wave.recording {
        color: var(--color-progress);
    }

    .note-recorder-buttons {
        flex: none;
        display: flex;
        gap: 6px;
    }

    .note-recorder-button {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        min-width: 34px;
        height: 34px;
        padding: 0 10px;
        border-radius: 6px;
        font-family: inherit;
        font-size: 0.88rem;
        white-space: nowrap;
    }

    .note-recorder-button i {
        font-size: 16px;
    }

    /* Pause and Resume stand in one place and take the same room. */
    .note-recorder-button.pause {
        min-width: 94px;
    }

    .note-recorder-button.record {
        background: var(--color-tint-red-bg);
        color: var(--color-tint-red-fg);
    }

    .note-recorder-button.record:hover {
        background: var(--color-tint-red-line);
        color: var(--color-tint-red-fg);
    }

    .note-recorder-button.send {
        background: var(--color-accent);
        color: var(--color-on-fill);
    }

    .note-recorder-button.send:hover {
        background: var(--color-focus);
        color: var(--color-on-fill);
    }

    .note-recorder-hint {
        display: grid;
        grid-template-rows: 1fr;
        transition: grid-template-rows 0.22s ease;
    }

    .note-recorder-hint-enter-from,
    .note-recorder-hint-leave-to {
        grid-template-rows: 0fr;
    }

    .note-recorder-hint > div {
        min-height: 0;
        overflow: hidden;
    }

    .note-recorder-hint-text {
        padding: 6px 14px;
        background: var(--color-tint-orange-bg);
        color: var(--color-tint-orange-fg);
        font-size: 0.88rem;
        line-height: 1.35;
    }

    /* On a phone the icons speak alone. */
    @container (max-width: 560px) {
        .note-recorder-button i + span {
            display: none;
        }

        .note-recorder-button.pause {
            min-width: 34px;
        }

        .note-recorder-button {
            padding: 0 8px;
        }
    }

    /* The reason takes the whole row, its buttons the next one. */
    @container (max-width: 420px) {
        .note-recorder-bar.failed {
            flex-wrap: wrap;
            row-gap: 6px;
        }

        .note-recorder-bar.failed .note-recorder-text {
            flex-basis: calc(100% - 40px);
        }

        .note-recorder-bar.failed .note-recorder-buttons {
            margin-left: auto;
        }
    }
`;
