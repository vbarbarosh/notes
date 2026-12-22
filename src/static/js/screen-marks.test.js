const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PICTURE = {width: 1920, height: 1080};

describe('screen-marks.js', function () {
    const page = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'screen-marks.js'), 'utf8'), page);

    describe('mark_width_from_picture', function () {
        it('is 5 pixels on a Full HD picture', function () {
            assert.equal(page.mark_width_from_picture(PICTURE), 5);
        });
        it('grows with the picture, so it looks the same on a 4K one', function () {
            assert.equal(page.mark_width_from_picture({width: 3840, height: 2160}), 10);
        });
        it('stays visible on a tiny picture', function () {
            assert.equal(page.mark_width_from_picture({width: 100, height: 60}), 2);
        });
        it('is the same for a picture standing and lying', function () {
            assert.equal(page.mark_width_from_picture({width: 1080, height: 1920}), 5);
        });
    });

    describe('mark_move', function () {
        it('leads a pen through every point', function () {
            const mark = page.mark_begin('pen', '#f00', 5, [0, 0]);
            page.mark_move(mark, [10, 0]);
            page.mark_move(mark, [20, 5]);
            assert.deepEqual(plain(mark.points), [[0, 0], [10, 0], [20, 5]]);
        });
        it('skips the points of a pen that stands still', function () {
            const mark = page.mark_begin('pen', '#f00', 6, [0, 0]);
            page.mark_move(mark, [1, 1]);
            assert.deepEqual(plain(mark.points), [[0, 0]]);
        });
        it('stretches an arrow and a box from the first point', function () {
            for (const tool of ['arrow', 'box']) {
                const mark = page.mark_begin(tool, '#f00', 5, [10, 10]);
                page.mark_move(mark, [50, 50]);
                page.mark_move(mark, [5, 90]);
                assert.deepEqual(plain(mark.points), [[10, 10], [5, 90]]);
            }
        });
    });

    describe('is_mark_seen', function () {
        it('keeps a dot of the pen', function () {
            assert.equal(page.is_mark_seen(page.mark_begin('pen', '#f00', 5, [1, 1])), true);
        });
        it('drops an arrow and a box that were only a press', function () {
            for (const tool of ['arrow', 'box']) {
                const mark = page.mark_begin(tool, '#f00', 5, [1, 1]);
                assert.equal(page.is_mark_seen(mark), false);
                page.mark_move(mark, [3, 3]);
                assert.equal(page.is_mark_seen(mark), false);
                page.mark_move(mark, [100, 3]);
                assert.equal(page.is_mark_seen(mark), true);
            }
        });
    });

    describe('arrow_head_from_points', function () {
        it('stands across the line, its neck behind the tip', function () {
            const head = page.arrow_head_from_points([0, 0], [100, 0], 4);
            assert.deepEqual(plain(head), {neck: [80, 0], left: [80, 11], right: [80, -11]});
        });
        it('is shorter than a short arrow', function () {
            const head = page.arrow_head_from_points([0, 0], [0, 10], 4);
            assert.deepEqual(plain(head.neck), [0, 3]);
        });
        it('is finite for an arrow of no length', function () {
            const head = page.arrow_head_from_points([7, 7], [7, 7], 4);
            assert.deepEqual(plain(head), {neck: [7, 7], left: [7, 7], right: [7, 7]});
        });
    });

    describe('steps', function () {
        it('undoes one mark after the other, and then nothing', function () {
            let steps = page.mark_steps_begin();
            steps = page.mark_steps_add(steps, 'a');
            steps = page.mark_steps_add(steps, 'b');
            assert.deepEqual(plain(page.marks_of_steps(steps)), ['a', 'b']);
            steps = page.mark_steps_undo(steps);
            assert.deepEqual(plain(page.marks_of_steps(steps)), ['a']);
            steps = page.mark_steps_undo(page.mark_steps_undo(steps));
            assert.deepEqual(plain(page.marks_of_steps(steps)), []);
            assert.equal(steps.length, 1);
        });
        it('brings a cleared picture back', function () {
            const steps = page.mark_steps_add(page.mark_steps_begin(), 'a');
            const steps_cleared = page.mark_steps_clear(steps);
            assert.deepEqual(plain(page.marks_of_steps(steps_cleared)), []);
            assert.deepEqual(plain(page.marks_of_steps(page.mark_steps_undo(steps_cleared))), ['a']);
        });
        it('makes no step of clearing an empty picture', function () {
            const steps = page.mark_steps_begin();
            assert.equal(page.mark_steps_clear(steps), steps);
        });
    });

    describe('frame_from_picture', function () {
        it('is the picture itself, its sides even', function () {
            assert.deepEqual(plain(page.frame_from_picture({width: 1501, height: 807})), {width: 1500, height: 806, scale: 1});
        });
        it('holds a larger picture to 2560 pixels, lying and standing', function () {
            assert.deepEqual(pick(page.frame_from_picture({width: 3840, height: 2160})), [2560, 1440]);
            assert.deepEqual(pick(page.frame_from_picture({width: 1440, height: 5120})), [720, 2560]);
        });
        it('is never empty', function () {
            assert.deepEqual(pick(page.frame_from_picture({width: 1, height: 1})), [2, 2]);
        });
    });

    describe('frame_scale', function () {
        const frame = {width: 1500, height: 806, scale: 1};
        it('leaves the picture as it is for the pixel the even sides cut off', function () {
            assert.equal(page.frame_scale(frame, {width: 1501, height: 807}), 1);
        });
        it('does not enlarge a window that got smaller: its content stays in place', function () {
            assert.equal(page.frame_scale(frame, {width: 700, height: 300}), 1);
        });
        it('shrinks a window that got larger until all of it is in', function () {
            const picture = {width: 3000, height: 900};
            const scale = page.frame_scale(frame, picture);
            assert.ok(picture.width*scale <= frame.width + 1);
            assert.ok(picture.height*scale <= frame.height + 1);
        });
    });

    describe('composer_draw', function () {
        it('draws a mark on the same point of the picture after a resize', function () {
            const composer = page.composer_make(canvas_fake);
            const mark = page.mark_begin('box', '#f00', 4, [100, 50]);
            page.mark_move(mark, [300, 150]);
            page.composer_marks_put(composer, [mark], null);
            page.composer_draw(composer, 'image', {width: 1000, height: 600});
            assert.deepEqual(composer.layer.box(), [100, 50, 200, 100]);
            page.composer_draw(composer, 'image', {width: 800, height: 600});
            assert.deepEqual(composer.layer.box(), [100, 50, 200, 100]);
            page.composer_draw(composer, 'image', {width: 2002, height: 600});
            assert.deepEqual(composer.layer.box(), [50, 25, 100, 50]);
        });
        it('keeps the size of the first frame', function () {
            const composer = page.composer_make(canvas_fake);
            page.composer_draw(composer, 'image', {width: 1000, height: 600});
            const canvas = composer.canvas;
            page.composer_draw(composer, 'image', {width: 400, height: 900});
            assert.equal(composer.canvas, canvas);
            assert.deepEqual([canvas.width, canvas.height], [1000, 600]);
        });
        it('draws the finished marks once, not for every frame', function () {
            const composer = page.composer_make(canvas_fake);
            const mark = page.mark_begin('pen', '#f00', 4, [100, 50]);
            page.composer_marks_put(composer, [mark], null);
            for (let i = 0; i < 5; ++i) {
                page.composer_draw(composer, 'image', {width: 1000, height: 600});
            }
            assert.equal(composer.layer.names.filter(v => v === 'clearRect').length, 1);
        });
    });
});

// Values made inside the vm have prototypes of their own.
function plain(value)
{
    return JSON.parse(JSON.stringify(value));
}

function pick(frame)
{
    return [frame.width, frame.height];
}

/**
 * A canvas that writes down the calls; `box()` is its last rectangle where it
 * lands on the canvas.
 */
function canvas_fake(width, height)
{
    const names = [];
    let scale = 1;
    let rect = null;

    const ctx = new Proxy({}, {
        get: function (target, name) {
            return function (...args) {
                names.push(name);
                if (name === 'setTransform') {
                    scale = args[0];
                }
                if (name === 'rect') {
                    rect = args.map(v => v*scale);
                }
            };
        },
        set: () => true,
    });
    return {width, height, names, getContext: () => ctx, box: () => rect.map(v => Math.round(v))};
}
