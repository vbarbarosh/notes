// The recording of a shared screen: the pictures with their marks, the voice
// and the sound of a shared tab, written into one file. No interface here; the
// component screen-recorder shows it.

const SCREEN_FPS = 30;
// Bits a second for each pixel of the frame: 5 Mbit/s for Full HD, a ceiling
// that a page where little moves stays far below.
const SCREEN_BITS_PER_PIXEL = 2.4;
const SCREEN_MAX_BITS = 12000000;
const SCREEN_AUDIO_BITS = 128000;
// How often the recorder hands over what it has.
const SCREEN_PART_MS = 1000;

/**
 * Whether this browser can share a screen and write it down; hardly a phone can.
 */
function can_capture_screen()
{
    return !!navigator.mediaDevices?.getDisplayMedia && !!recording_type('video');
}

/**
 * Firefox does not say what was picked; a picture of the screen's own size is
 * taken for the screen.
 */
function is_whole_screen(stream, picture)
{
    const {displaySurface} = stream.getVideoTracks()[0].getSettings();
    if (displaySurface) {
        return displaySurface === 'monitor';
    }
    return (Math.abs(picture.width - screen.width*devicePixelRatio) <= 2)
        && (Math.abs(picture.height - screen.height*devicePixelRatio) <= 2);
}

/**
 * The browser's own picker.
 *
 * @return {Promise<MediaStream>} rejects with NotAllowedError when cancelled
 */
function screen_pick()
{
    const options = {
        video: {frameRate: {ideal: SCREEN_FPS, max: SCREEN_FPS}},
        audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false},
        // A page that films itself is a tunnel.
        selfBrowserSurface: 'exclude',
    };
    if (window.CaptureController && CaptureController.prototype.setFocusBehavior) {
        // Stay here, where one draws, instead of jumping to the shared tab.
        options.controller = new CaptureController();
        options.controller.setFocusBehavior('no-focus-change');
    }
    return navigator.mediaDevices.getDisplayMedia(options);
}

/**
 * Records what `screen_pick` gave, from the first picture to `stop()`.
 *
 * @param {MediaStream} stream
 * @param {object} on
 * @param {function} on.picture - ({width, height}): the first picture, then each new size
 * @param {function} on.tick - (): a few times a second, in a hidden tab too
 * @param {function} on.still - (image): the frozen picture that `freeze()` asked for
 * @param {function} on.end - (): the sharing was stopped outside of the page
 * @param {function} on.give_up - (error): the browser records no more, by itself.
 *     After both, what was recorded waits for `stop()`
 */
function screen_capture(stream, on)
{
    const started_at = new Date();
    const parts = [];
    // Nobody listens to it: a longer buffer keeps the voice in step with the
    // picture on a busy computer, where a short one loses pieces of it.
    const audio = new AudioContext({latencyHint: 'playback'});
    const sound = audio.createMediaStreamDestination();
    const worker = new Worker('js/screen-worker.js');
    const frames = has_frame_streams() ? frames_of_worker(stream, worker) : frames_of_page(stream, worker);

    let recorder = null;
    let recorder_stopped = null;
    let voice = null;
    let ms_before = 0;
    let time0 = null;
    let is_over = false;

    silence_begin(audio, sound);
    if (stream.getAudioTracks().length) {
        audio.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(sound);
    }
    stream.getVideoTracks()[0].addEventListener('ended', () => on.end());
    worker.addEventListener('message', function (event) {
        if (event.data.type === 'tick') {
            on.tick();
        }
    });
    worker.addEventListener('error', v => give_up(new Error(recorder ? v.message : 'a part of the page did not load')));
    frames.begin({picture: picture_take, still: on.still});

    return {
        seconds,
        pause,
        resume,
        stop,
        voice_open,
        voice_mute,
        marks_put: frames.marks_put,
        live_put: frames.live_put,
        freeze: frames.freeze,
        thaw: frames.thaw,
    };

    function picture_take(picture) {
        // The first one may still be on its way when the recording is over.
        if (is_over) {
            return;
        }
        if (!recorder) {
            try {
                recorder = recorder_begin(frame_from_picture(picture));
            }
            catch (error) {
                give_up(error);
                return;
            }
        }
        on.picture(picture);
    }

    function recorder_begin(frame) {
        let failure = null;

        const bits = Math.round(frame.width*frame.height*SCREEN_BITS_PER_PIXEL);
        const out = new MediaRecorder(new MediaStream([frames.track, ...sound.stream.getAudioTracks()]), {
            mimeType: recording_type('video'),
            videoBitsPerSecond: Math.min(SCREEN_MAX_BITS, bits),
            audioBitsPerSecond: SCREEN_AUDIO_BITS,
        });
        out.addEventListener('dataavailable', v => parts.push(v.data));
        out.addEventListener('error', v => failure = v.error);
        // The last part comes after an error, and only then the stop.
        recorder_stopped = new Promise(v => out.addEventListener('stop', v));
        recorder_stopped.then(() => give_up(failure || new Error('the browser stopped it')));
        out.start(SCREEN_PART_MS);
        time0 = performance.now();
        frames.repeat();
        return out;
    }

    // Any end that `stop()` did not ask for.
    function give_up(error) {
        if (!is_over) {
            on.give_up(error);
        }
    }

    // What the file holds so far: the pauses are not in it.
    function seconds() {
        return (ms_before + ((time0 === null) ? 0 : performance.now() - time0))/1000;
    }

    function pause() {
        recorder.pause();
        ms_before = seconds()*1000;
        time0 = null;
    }

    function resume() {
        recorder.resume();
        time0 = performance.now();
        frames.repeat();
    }

    /**
     * Ends the recording and lets go of the screen, the microphone and the
     * sound: only then the browser takes its sharing bar away.
     *
     * @return {Promise<File|null>} null when not even one picture came
     */
    async function stop() {
        is_over = true;
        if (recorder) {
            // It may have stopped by itself.
            if (recorder.state !== 'inactive') {
                recorder.stop();
            }
            await recorder_stopped;
        }
        tracks_stop(stream);
        if (voice) {
            tracks_stop(voice);
        }
        frames.end();
        worker.postMessage({type: 'end'});
        await audio.close();
        if (!parts.length) {
            return null;
        }
        return recording_file(parts, {name: 'screen', type: recorder.mimeType, started_at});
    }

    /**
     * Adds the microphone to a running recording; the picture does not wait
     * for the browser's question about it.
     *
     * @param {function} on_lost - the microphone was unplugged or taken away
     */
    async function voice_open(on_lost) {
        const opened = await navigator.mediaDevices.getUserMedia({audio: true});
        if (is_over) {
            tracks_stop(opened);
            return;
        }
        voice = opened;
        voice.getTracks()[0].addEventListener('ended', on_lost);
        audio.createMediaStreamSource(voice).connect(sound);
    }

    function voice_mute(is_muted) {
        voice.getTracks()[0].enabled = !is_muted;
    }
}

/**
 * Chrome writes neither sound nor picture while the sound track of a recording
 * has given nothing yet, so there is always a source, and it is silent.
 */
function silence_begin(audio, sound)
{
    const source = audio.createConstantSource();
    const gain = audio.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(sound);
    source.start();
}

function has_frame_streams()
{
    return !!window.MediaStreamTrackProcessor && !!window.MediaStreamTrackGenerator;
}

function tracks_stop(stream)
{
    for (const track of stream.getTracks()) {
        track.stop();
    }
}

/**
 * Chrome and Edge: the pictures go through the worker, the page only says what
 * is drawn on them.
 */
function frames_of_worker(stream, worker)
{
    const track = new MediaStreamTrackGenerator({kind: 'video'});
    return {track, begin, end, repeat, marks_put, live_put, freeze, thaw};

    function begin(on) {
        const {readable} = new MediaStreamTrackProcessor({track: stream.getVideoTracks()[0]});
        const {writable} = track;
        worker.addEventListener('message', function (event) {
            const message = event.data;
            switch (message.type) {
            case 'picture':
                on.picture({width: message.width, height: message.height});
                break;
            case 'still':
                on.still(message.bitmap);
                break;
            }
        });
        worker.postMessage({type: 'start', readable, writable}, [readable, writable]);
    }

    function end() {
        track.stop();
    }

    function repeat() {
        worker.postMessage({type: 'repeat'});
    }

    function marks_put(marks, live) {
        worker.postMessage({type: 'marks', marks, live});
    }

    function live_put(live) {
        worker.postMessage({type: 'live', live});
    }

    function freeze() {
        worker.postMessage({type: 'freeze'});
    }

    function thaw() {
        worker.postMessage({type: 'thaw'});
    }
}

/**
 * The other browsers: a canvas of the page. The worker's clock drives it,
 * because the page's own timers slow down in a hidden tab.
 */
function frames_of_page(stream, worker)
{
    const composer = composer_make(canvas_make);
    const video = document.createElement('video');
    const out = {track: null, begin, end, repeat, marks_put, live_put, freeze, thaw};

    let on = null;
    let still = null;
    let size = {width: 0, height: 0};

    return out;

    function begin(handlers) {
        on = handlers;
        video.muted = true;
        video.playsInline = true;
        video.srcObject = new MediaStream(stream.getVideoTracks());
        // Refused when the recording ends before the video starts.
        video.play().catch(() => {});
        worker.addEventListener('message', function (event) {
            if (event.data.type === 'tick') {
                frame_draw();
            }
        });
        worker.postMessage({type: 'clock', ms: 1000/SCREEN_FPS});
    }

    function frame_draw() {
        if (!video.videoWidth) {
            return;
        }
        if (still) {
            composer_draw(composer, still, size);
            return;
        }
        const is_resized = (video.videoWidth !== size.width) || (video.videoHeight !== size.height);
        size = {width: video.videoWidth, height: video.videoHeight};
        composer_draw(composer, video, size);
        if (!out.track) {
            out.track = composer.canvas.captureStream(SCREEN_FPS).getVideoTracks()[0];
        }
        if (is_resized) {
            on.picture(size);
        }
    }

    function end() {
        video.srcObject = null;
        if (out.track) {
            out.track.stop();
        }
    }

    // The clock draws the next frame within 33 ms anyway.
    function repeat() {
    }

    function marks_put(marks, live) {
        composer_marks_put(composer, marks, live);
    }

    function live_put(live) {
        composer_live_put(composer, live);
    }

    async function freeze() {
        still = await createImageBitmap(video);
        on.still(still);
    }

    function thaw() {
        still = null;
    }
}

function canvas_make(width, height)
{
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}
