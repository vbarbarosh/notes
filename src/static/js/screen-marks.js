// The marks drawn over a recorded picture and the frame they are filmed in.
// Loaded by the page, which shows them while they are drawn, and by
// screen-worker.js, which puts them into the file: one code draws both, so
// the file gets what the user saw.
//
// A mark is {tool, color, width, points}, its points in pixels of the picture
// from the top left corner. There a window keeps its content when it is
// resized, so a mark stays on what it points at.

// A colour of a mark belongs to the picture, not to the theme of the page. Each
// of them reads on a white picture and on a black one.
const MARK_COLORS = [
    {value: '#ff3b30', label: 'Red'},
    {value: '#ffcc00', label: 'Yellow'},
    {value: '#34c759', label: 'Green'},
    {value: '#2f8fff', label: 'Blue'},
    {value: '#bf5af2', label: 'Violet'},
];

const MARK_TOOLS = [
    {value: 'pen', label: 'Pen', icon: 'ti-pencil'},
    {value: 'arrow', label: 'Arrow', icon: 'ti-arrow-up-right'},
    {value: 'box', label: 'Box', icon: 'ti-rectangle'},
];

// The dark edge that holds a yellow line together on a white picture.
const MARK_EDGE_COLOR = 'rgba(0, 0, 0, 0.5)';

// The longest side of a recorded frame.
const FRAME_LONG_SIDE = 2560;

/**
 * The line of a mark, in pixels of the picture: 5 on a Full HD picture and as
 * thick to the eye on any other.
 *
 * @param {{width: number, height: number}} picture
 * @return {number}
 */
function mark_width_from_picture(picture)
{
    return Math.max(2, Math.sqrt(picture.width*picture.height)/288);
}

function mark_begin(tool, color, width, point)
{
    return {tool, color, width, points: [point]};
}

/**
 * The mark with the pointer at its new place: a pen goes on from its last
 * point, an arrow or a box is stretched from its first one.
 */
function mark_move(mark, point)
{
    if (mark.tool !== 'pen') {
        mark.points = [mark.points[0], point];
        return;
    }
    const last = mark.points[mark.points.length - 1];
    if (points_distance(last, point) >= mark.width/3) {
        mark.points.push(point);
    }
}

/**
 * Whether a finished mark is worth keeping: a dot of the pen is, an arrow or a
 * box of a press without a move is not.
 */
function is_mark_seen(mark)
{
    if (mark.tool === 'pen') {
        return true;
    }
    return (mark.points.length === 2) && (points_distance(mark.points[0], mark.points[1]) > mark.width*2);
}

function points_distance(a, b)
{
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * The head of an arrow: its two back corners, and the neck where the line
 * ends, so that the line does not blunt the tip.
 */
function arrow_head_from_points(from, to, width)
{
    const length = points_distance(from, to);
    const size = Math.min(width*5, length*0.7);
    const dx = length ? (to[0] - from[0])/length : 1;
    const dy = length ? (to[1] - from[1])/length : 0;
    const x = to[0] - dx*size;
    const y = to[1] - dy*size;
    const half = size*0.55;
    return {
        neck: [x, y],
        left: [x - dy*half, y + dx*half],
        right: [x + dy*half, y - dx*half],
    };
}

/**
 * Draws the marks in pixels of the picture; the context's transform puts them
 * at the size the picture is shown in.
 */
function marks_draw(ctx, marks)
{
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const mark of marks) {
        const has_head = mark_path(ctx, mark);
        ctx.strokeStyle = MARK_EDGE_COLOR;
        ctx.lineWidth = mark.width*1.7;
        ctx.stroke();
        ctx.strokeStyle = mark.color;
        ctx.lineWidth = mark.width;
        ctx.stroke();
        if (has_head) {
            ctx.fillStyle = mark.color;
            ctx.fill();
        }
    }
}

/**
 * @return {boolean} whether the path has a part to fill
 */
function mark_path(ctx, mark)
{
    const from = mark.points[0];
    const to = mark.points[mark.points.length - 1];
    ctx.beginPath();
    switch (mark.tool) {
    case 'arrow': {
        const head = arrow_head_from_points(from, to, mark.width);
        ctx.moveTo(from[0], from[1]);
        ctx.lineTo(head.neck[0], head.neck[1]);
        ctx.moveTo(to[0], to[1]);
        ctx.lineTo(head.left[0], head.left[1]);
        ctx.lineTo(head.right[0], head.right[1]);
        ctx.closePath();
        return true;
    }
    case 'box':
        ctx.rect(from[0], from[1], to[0] - from[0], to[1] - from[1]);
        return false;
    default:
        ctx.moveTo(from[0], from[1]);
        // Through the middles between the points: a quick stroke stays round.
        for (let i = 1, end = mark.points.length - 1; i < end; ++i) {
            const [x, y] = mark.points[i];
            const [next_x, next_y] = mark.points[i + 1];
            ctx.quadraticCurveTo(x, y, (x + next_x)/2, (y + next_y)/2);
        }
        // A canvas draws nothing for a line of no length: a dot gets some.
        ctx.lineTo(to[0] + 0.01, to[1]);
        return false;
    }
}

// The steps of drawing: the marks after each one, the first of them none. An
// undo drops the last step, so it brings a cleared picture back as well.

function mark_steps_begin()
{
    return [[]];
}

function marks_of_steps(steps)
{
    return steps[steps.length - 1];
}

function mark_steps_add(steps, mark)
{
    return [...steps, [...marks_of_steps(steps), mark]];
}

function mark_steps_clear(steps)
{
    return marks_of_steps(steps).length ? [...steps, []] : steps;
}

function mark_steps_undo(steps)
{
    return (steps.length > 1) ? steps.slice(0, -1) : steps;
}

/**
 * The frame of the file for the first picture. It stays for the whole
 * recording: a video cannot change its size half way. Both sides are even, as
 * H.264 wants them.
 *
 * @param {{width: number, height: number}} picture
 * @return {{width: number, height: number, scale: number}}
 */
function frame_from_picture(picture)
{
    const scale = Math.min(1, FRAME_LONG_SIDE/Math.max(picture.width, picture.height));
    return {
        width: Math.max(2, Math.floor(picture.width*scale/2)*2),
        height: Math.max(2, Math.floor(picture.height*scale/2)*2),
        scale,
    };
}

/**
 * How large a picture stands in the frame, from its top left corner. A picture
 * that got smaller keeps its scale, so its content does not move; one that no
 * longer fits is shrunk whole. The one pixel is what the even sides cut off.
 */
function frame_scale(frame, picture)
{
    return Math.min(frame.scale, (frame.width + 1)/picture.width, (frame.height + 1)/picture.height);
}

/**
 * Puts pictures and marks together into frames.
 *
 * @param {function} canvas_make - (width, height) => canvas, of the page or offscreen
 */
function composer_make(canvas_make)
{
    return {
        canvas_make,
        canvas: null,
        ctx: null,
        frame: null,
        layer: null,
        layer_ctx: null,
        layer_scale: 0,
        marks: [],
        live: null,
    };
}

/**
 * @param {object} composer
 * @param {object[]} marks - the finished marks
 * @param {object|null} live - the mark being drawn
 */
function composer_marks_put(composer, marks, live)
{
    composer.marks = marks;
    composer.live = live;
    composer.layer_scale = 0;
}

function composer_live_put(composer, live)
{
    composer.live = live;
}

/**
 * Draws one frame on the composer's canvas. The finished marks are kept on a
 * layer of their own, so a hundred of them cost a frame as little as one.
 *
 * @param {object} composer
 * @param {CanvasImageSource} image
 * @param {{width: number, height: number}} picture - the size of the image
 */
function composer_draw(composer, image, picture)
{
    if (!composer.canvas) {
        composer.frame = frame_from_picture(picture);
        composer.canvas = composer.canvas_make(composer.frame.width, composer.frame.height);
        composer.ctx = composer.canvas.getContext('2d', {alpha: false});
        composer.layer = composer.canvas_make(composer.frame.width, composer.frame.height);
        composer.layer_ctx = composer.layer.getContext('2d');
    }
    const {ctx, frame} = composer;
    const scale = frame_scale(frame, picture);
    const width = picture.width*scale;
    const height = picture.height*scale;
    if ((width < frame.width) || (height < frame.height)) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, frame.width, frame.height);
    }
    ctx.drawImage(image, 0, 0, width, height);
    if (!composer.marks.length && !composer.live) {
        return;
    }
    if (composer.layer_scale !== scale) {
        composer_layer_draw(composer, scale);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    ctx.drawImage(composer.layer, 0, 0);
    if (composer.live) {
        ctx.scale(scale, scale);
        marks_draw(ctx, [composer.live]);
    }
    ctx.restore();
}

function composer_layer_draw(composer, scale)
{
    const ctx = composer.layer_ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, composer.frame.width, composer.frame.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    marks_draw(ctx, composer.marks);
    composer.layer_scale = scale;
}
