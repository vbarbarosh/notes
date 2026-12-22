const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const {mock} = require('node:test');

// The part of the page's script that saves to a note; the rest of the page is made up here.
const html = fs.readFileSync(`${__dirname}/fs.html`, 'utf8');
const script = html.slice(html.indexOf('  var NOTE = null;'), html.indexOf('  function blobToDataURL('));
const format_save_error = fs.readFileSync(`${__dirname}/js/format-save-error.js`, 'utf8');

describe('fs.html, saving to a note', function () {
    beforeEach(() => mock.timers.enable({apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 22)}));
    afterEach(() => mock.timers.reset());

    it('saves what is typed while a save is on its way', async function () {
        const page = make_page({'a.txt': 'start'});
        page.type('a.txt', 'start one');
        await pass(800);
        assert.deepEqual(page.sent(), ['PUT a.txt start one']);
        page.type('a.txt', 'start one two');
        await pass(5000);
        await page.answer(200);
        assert.deepEqual(page.sent(), ['PUT a.txt start one two']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
    });
    it('saves meanwhile when one types without a pause', async function () {
        const page = make_page({'a.txt': ''});
        for (let i = 1; i <= 50; ++i) {
            page.type('a.txt', 'x'.repeat(i));
            await pass(100);
        }
        assert.deepEqual(page.sent(), [`PUT a.txt ${'x'.repeat(50)}`]);
    });
    it('says why a save failed, and tries again ever less often until it gets through', async function () {
        const page = make_page({'a.txt': 'start'});
        page.type('a.txt', 'more');
        await pass(800);
        assert.deepEqual(page.sent(), ['PUT a.txt more']);
        await page.answer(500);
        assert.equal(page.noteFailure, 'the server failed (500)');
        for (const ms of [5000, 10000, 20000, 40000, 60000, 60000]) {
            await pass(ms - 1);
            assert.deepEqual(page.sent(), []);
            await pass(1);
            assert.deepEqual(page.sent(), ['PUT a.txt more']);
            await page.answer(null);
            assert.equal(page.noteFailure, 'no connection to the server');
        }
        await pass(60000);
        assert.deepEqual(page.sent(), ['PUT a.txt more']);
        await page.answer(200);
        assert.equal(page.noteFailure, '');
        assert.deepEqual(page.toasts, ['Could not save to note: the server failed (500)', 'Could not save to note: no connection to the server']);
        await pass(600000);
        assert.deepEqual(page.sent(), []);
    });
    it('tells of a save that takes long until all is saved, and asks before it is closed', async function () {
        const page = make_page({'a.txt': 'start'});
        page.type('a.txt', 'one');
        await pass(800);
        await pass(999);
        assert.equal(page.noteIsSlow, false);
        await pass(1);
        assert.equal(page.noteIsSlow, true);
        page.type('a.txt', 'one two');
        await page.answer(200);
        assert.equal(page.noteIsSlow, true);
        assert.equal(page.close(), true);
        assert.deepEqual(page.sent(), ['PUT a.txt one', 'PUT a.txt one two']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
        assert.equal(page.noteIsSlow, false);
        assert.equal(page.close(), false);
    });
    it('gives up a request without an answer, a big file after a longer time, and tries again', async function () {
        const page = make_page({'a.txt': 'start', 'b.txt': 'start'});
        page.type('a.txt', 'more');
        page.type('b.txt', 'x'.repeat(2000000));
        await pass(800);
        assert.deepEqual(page.sent(), ['PUT a.txt more']);
        await page.answer('no answer');
        await page.answer('no answer');
        assert.equal(page.noteFailure, 'the server does not answer');
        assert.deepEqual(page.limits.map(v => Math.round(v/1000)), [30, 230]);
        page.sent();
        await pass(5000);
        assert.deepEqual(page.sent(), ['PUT a.txt more']);
    });
    it('saves the other files when one is refused', async function () {
        const page = make_page({'a.txt': '', 'b.txt': ''});
        page.type('a.txt', 'A');
        page.type('b.txt', 'B');
        await pass(800);
        assert.deepEqual(page.sent(), ['PUT a.txt A']);
        await page.answer(413);
        assert.deepEqual(page.sent(), ['PUT b.txt B']);
        await page.answer(200);
        assert.equal(page.noteFailure, 'too big for the server (a.txt)');
    });
    it('sends a file whole to its new name when the answer to the renaming was lost', async function () {
        const page = make_page({'a.txt': 'start'});
        page.file('a.txt').name = 'z.txt';
        page.type('z.txt', 'more');
        await pass(800);
        assert.deepEqual(page.sent(), ['PATCH a.txt {"path":"z.txt"}']);
        await page.answer(null);
        assert.deepEqual(page.sent(), []);
        await pass(5000);
        assert.deepEqual(page.sent(), ['PATCH a.txt {"path":"z.txt"}']);
        await page.answer(404);
        assert.deepEqual(page.sent(), ['PUT z.txt more']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
    });
    it('sends every changed file when the page is closed', async function () {
        const page = make_page({'a.txt': '', 'b.txt': '', 'c.txt': ''});
        page.type('a.txt', 'A');
        page.type('b.txt', 'B');
        assert.equal(page.close(), false);
        assert.deepEqual(page.sent(), ['PUT a.txt A keepalive', 'PUT b.txt B keepalive']);
    });
    it('asks before it is closed when the last save would not do', async function () {
        const page = make_page({'a.txt': 'start'});
        assert.equal(page.close(), false);
        page.type('a.txt', 'x'.repeat(100000));
        assert.equal(page.close(), true);
        page.type('a.txt', 'start');
        assert.equal(page.close(), false);
        page.type('a.txt', 'more');
        assert.equal(page.close(), false);
        page.file('a.txt').name = 'z.txt';
        assert.equal(page.close(), true);
    });
    it('asks before it is closed after a save that failed', async function () {
        const page = make_page({'a.txt': 'start'});
        page.type('a.txt', 'more');
        await pass(800);
        await page.answer(507);
        assert.equal(page.close(), true);
    });
});

// `answer(status)` answers the oldest request, null loses its connection, 'no answer' lets its time run out.
// `sent()` gives what was sent since it was asked last. `close()` tells whether the page asked before it was closed.
function make_page(texts)
{
    const listeners = {};
    const waiting = [];
    let sent = [];
    const files = Object.entries(texts).map(v => ({id: v[0], name: v[0], content: v[1]}));
    const page = vm.createContext({
        AbortSignal: {timeout: v => page.limits.push(v)},
        Blob, Date, FormData, URLSearchParams, clearTimeout, setTimeout,
        S: {files},
        app_fetch: fetch_later,
        fileById: v => files.find(vv => vv.id === v) || null,
        fileBytes: v => v.content.length,
        limits: [],
        location: {search: '?note=20261222_101500'},
        mimeForName: () => 'text/plain',
        renderFooter: () => {},
        showToast: v => page.toasts.push(v),
        textBytes: v => v.length,
        toasts: [],
        window: {addEventListener: add_listener},
        zipPath: v => v.name,
    });
    vm.runInContext(format_save_error, page);
    vm.runInContext(script, page);
    page.notePushSettings = function () {};
    page.noteIndex = Object.fromEntries(files.map(v => [v.id, {path: v.name, content: v.content}]));
    return Object.assign(page, {
        file: v => files.find(vv => vv.name === v),
        type: function (name, content) {
            page.file(name).content = content;
            page.noteScheduleSave();
        },
        sent: function () {
            const out = sent;
            sent = [];
            return out;
        },
        answer: async function (status) {
            const {resolve, reject} = waiting.shift();
            if (status === 'no answer') {
                reject(new DOMException('signal timed out', 'TimeoutError'));
            }
            else if (status) {
                resolve({ok: status < 300, status});
            }
            else {
                reject(new TypeError('Failed to fetch'));
            }
            await settle();
        },
        close: function () {
            let is_asked = false;
            listeners.beforeunload({preventDefault: function () {
                is_asked = true;
            }});
            if (!is_asked) {
                listeners.pagehide();
            }
            return is_asked;
        },
    });

    function add_listener(name, fn) {
        listeners[name] = fn;
    }

    // What was sent is told by its text: a file's is put into the form as a string here.
    function fetch_later(url, {method, body, keepalive}) {
        const text = (body instanceof FormData) ? page.file(url.split('/').pop()).content : body;
        sent.push([method, url.split('/').pop(), text, keepalive && 'keepalive'].filter(Boolean).join(' '));
        return new Promise((resolve, reject) => waiting.push({resolve, reject}));
    }
}

async function pass(ms)
{
    mock.timers.tick(ms);
    await settle();
}

function settle()
{
    return new Promise(v => setImmediate(v));
}
