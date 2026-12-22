// The pictures of a shared screen on their way to the file, each with the
// marks over it. They pass here and not in the page: while the user works in
// another tab the page of the notes is hidden, and a hidden page draws nothing
// and slows its timers down. A worker keeps its pace.
//
// Without the streams of frames (Firefox, Safari) the page composes on its own
// canvas, and this worker is only the clock that tells it when.

importScripts('screen-marks.js');

// The soonest a new mark follows the frame before it.
const MARK_FRAME_MS = 1000/30;
// A screen where nothing moves gives no pictures; the last one is written
// again after this long, so the file goes on to its end.
const STILL_FRAME_MS = 500;
const TICK_MS = 250;

const composer = composer_make((width, height) => new OffscreenCanvas(width, height));

let writer = null;
let picture = null;
let next_picture = null;
let is_frozen = false;
let written_at = 0;
let timer = null;

self.addEventListener('message', function (event) {
    const message = event.data;
    switch (message.type) {
    case 'clock':
        setInterval(() => postMessage({type: 'tick'}), message.ms);
        break;
    case 'start':
        writer = message.writable.getWriter();
        setInterval(tick, TICK_MS);
        pictures_read(message.readable);
        break;
    case 'marks':
        composer_marks_put(composer, message.marks, message.live);
        frame_schedule();
        break;
    case 'live':
        composer_live_put(composer, message.live);
        frame_schedule();
        break;
    case 'repeat':
        frame_write();
        break;
    case 'freeze':
        freeze();
        break;
    case 'thaw':
        thaw();
        break;
    case 'end':
        end();
        break;
    }
});

async function pictures_read(readable)
{
    const reader = readable.getReader();
    while (true) {
        const {done, value} = await reader.read();
        if (done) {
            break;
        }
        if (is_frozen) {
            next_picture?.close();
            next_picture = value;
            continue;
        }
        picture_put(value);
        frame_write();
    }
}

function picture_put(value)
{
    const width = value.displayWidth;
    const height = value.displayHeight;
    if (!picture || (picture.displayWidth !== width) || (picture.displayHeight !== height)) {
        postMessage({type: 'picture', width, height});
    }
    picture?.close();
    picture = value;
}

function tick()
{
    if (performance.now() - written_at >= STILL_FRAME_MS) {
        frame_write();
    }
    postMessage({type: 'tick'});
}

function frame_schedule()
{
    if (!timer) {
        timer = setTimeout(frame_write, Math.max(0, written_at + MARK_FRAME_MS - performance.now()));
    }
}

function frame_write()
{
    clearTimeout(timer);
    timer = null;
    if (!picture) {
        return;
    }
    // Even a picture without marks goes over the canvas: Chrome writes a bare
    // one in another range of colours, and the first mark would turn it grey.
    composer_draw(composer, picture, {width: picture.displayWidth, height: picture.displayHeight});
    written_at = performance.now();
    const frame = new VideoFrame(composer.canvas, {timestamp: Math.round(written_at*1000)});
    // Refused only when the recording is over and its track stopped.
    writer.write(frame).catch(() => frame.close());
}

// The picture stands still in the file while the user draws on it; the page
// gets a copy to show.
async function freeze()
{
    is_frozen = true;
    const bitmap = await createImageBitmap(picture);
    postMessage({type: 'still', bitmap}, [bitmap]);
}

function thaw()
{
    is_frozen = false;
    if (next_picture) {
        picture_put(next_picture);
        next_picture = null;
    }
    frame_write();
}

// A frame holds memory of the browser until it is closed.
function end()
{
    picture?.close();
    next_picture?.close();
    self.close();
}
