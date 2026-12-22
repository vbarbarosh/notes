const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {mock} = require('node:test');

// The parts of the page's script that save to a note and give names; the rest of the page is made up here.
const html = fs.readFileSync(`${__dirname}/fs.html`, 'utf8');
const script = [
    ['  var NOTE = null;', '  function blobToDataURL('],
    ['  function noteFile(', '  function noteFetchContent('],
    ['  async function readFile(', '  function dataUrlBytes('],
    ['  function folderSegs(', '  function resolveRef('],
    ['  function folderById(', '  function folderChainReadonly('],
    ['  function splitExt(', '  function importFileObj('],
    ['  function zipPath(', '  function zipName('],
    ['  function dataURLtoBytes(', '  function pngTextChunks('],
].map(v => html.slice(html.indexOf(v[0]), html.indexOf(v[1]))).join('\n');
const shared = ['format-save-error', 'decode-text'].map(v => fs.readFileSync(`${__dirname}/js/${v}.js`, 'utf8')).join('\n');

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
    it('saves a text with the mark it had at its start', async function () {
        const page = make_page({'a.txt': 'one'});
        page.file('a.txt').has_bom = true;
        page.type('a.txt', 'two');
        await pass(800);
        assert.deepEqual(page.sent(), ['PUT a.txt \uFEFFtwo']);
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
        assert.deepEqual(page.sent(), ['PUT z.txt?overwrite=0 start']);
        await page.answer(409);
        assert.deepEqual(page.sent(), ['GET z.txt']);
        await page.answer(200, 'start');
        assert.deepEqual(page.sent(), ['PUT z.txt more']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
        assert.deepEqual(page.names(), ['z.txt']);
    });
    it('knows a new file again whose answer was lost', async function () {
        const page = make_page({});
        page.add('plan.txt', 'mine');
        await pass(800);
        assert.deepEqual(page.sent(), ['PUT plan.txt?overwrite=0 mine']);
        await page.answer(null);
        page.type('plan.txt', 'mine too');
        await pass(5000);
        assert.deepEqual(page.sent(), ['PUT plan.txt?overwrite=0 mine']);
        await page.answer(409);
        assert.deepEqual(page.sent(), ['GET plan.txt']);
        await page.answer(200, 'mine');
        assert.deepEqual(page.sent(), ['PUT plan.txt mine too']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
        assert.deepEqual(page.names(), ['plan.txt']);
    });
    it('leaves a file that another tab has made in its place, and shows it', async function () {
        const page = make_page({});
        page.add('plan.txt', 'mine');
        await pass(800);
        await page.answer(null);
        await pass(5000);
        await page.answer(409);
        page.sent();
        await page.answer(200, 'ours');
        assert.deepEqual(page.sent(), ['PUT plan_2.txt?overwrite=0 mine']);
        await page.answer(201);
        assert.deepEqual(page.noteOps(), []);
        assert.deepEqual(page.names(), ['plan_2.txt', 'plan.txt']);
        assert.deepEqual(page.loaded, ['plan.txt']);
        assert.equal(page.toasts.at(-1), 'That name is taken, so it is called \u201cplan_2.txt\u201d');
    });
    it('gives a renamed file the next free name when another tab has taken it', async function () {
        const page = make_page({'a.txt': 'A'});
        page.rename('a.txt', 'b.txt');
        await pass(800);
        assert.deepEqual(page.sent(), ['PATCH a.txt {"path":"b.txt"}']);
        await page.answer(409);
        assert.deepEqual(page.sent(), ['PATCH a.txt {"path":"b_2.txt"}']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
        assert.deepEqual(page.names(), ['b_2.txt', 'b.txt']);
    });
    it('has a file leave its name before a new one takes it', async function () {
        const page = make_page({'b.txt': 'B'});
        page.add('new.txt', 'new', 0);
        page.rename('b.txt', 'c.txt');
        page.rename('new.txt', 'b.txt');
        await pass(800);
        assert.deepEqual(page.sent(), ['PATCH b.txt {"path":"c.txt"}']);
        await page.answer(200);
        assert.deepEqual(page.sent(), ['PUT b.txt?overwrite=0 new']);
        await page.answer(201);
        assert.deepEqual(page.noteOps(), []);
    });
    it('lets two files change names', async function () {
        const page = make_page({'a.txt': 'A', 'b.txt': 'B'});
        page.rename('a.txt', 'x.txt');
        page.rename('b.txt', 'a.txt');
        page.rename('x.txt', 'b.txt');
        await pass(800);
        assert.deepEqual(page.sent(), ['PATCH b.txt {"path":"b_id1.txt"}']);
        await page.answer(200);
        assert.deepEqual(page.sent(), ['PATCH a.txt {"path":"b.txt"}']);
        await page.answer(200);
        assert.deepEqual(page.sent(), ['PATCH b_id1.txt {"path":"a.txt"}']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
    });
    it('keeps a new file when the one deleted before it could not be removed yet', async function () {
        const page = make_page({'a.txt': 'old'});
        page.remove('a.txt');
        page.add('a.txt', 'new');
        await pass(800);
        assert.deepEqual(page.sent(), ['DELETE a.txt']);
        await page.answer(500);
        assert.deepEqual(page.sent(), ['PATCH a.txt {"path":"a_id1.txt"}']);
        await page.answer(200);
        assert.deepEqual(page.sent(), ['PUT a.txt?overwrite=0 new']);
        await page.answer(201);
        await pass(5000);
        assert.deepEqual(page.sent(), ['DELETE a_id1.txt']);
        await page.answer(200);
        assert.deepEqual(page.noteOps(), []);
    });
    it('leaves the name of a new file to the server when the page is closed', async function () {
        const page = make_page({'a.txt': ''});
        page.type('a.txt', 'A');
        page.add('plan.txt', 'mine');
        assert.equal(page.close(), false);
        assert.deepEqual(page.sent(), ['PUT a.txt A keepalive', 'POST files mine keepalive']);
        await page.answer(200);
        await page.answer(200, '{"path":"plan_2.txt"}');
        assert.equal(page.noteIndex['new plan.txt'].path, 'plan_2.txt');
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

describe('fs.html, names', function () {
    it('gives the next number to a name whose path is taken', function () {
        const page = make_page({'a.txt': '', 'a_2.txt': '', 'docs/plan.txt': '', 'docs/.env': '', 'v1.2/x.txt': '', 'x.tar.gz': ''});
        const {docs, 'v1.2': v12} = page.folder_ids();
        assert.equal(page.uniqueFileName('b.txt', null), 'b.txt');
        assert.equal(page.uniqueFileName('A.txt', null), 'A_3.txt');
        assert.equal(page.uniqueFileName('a.txt', docs), 'a.txt');
        assert.equal(page.uniqueFileName('plan.txt', docs), 'plan_2.txt');
        assert.equal(page.uniqueFileName('docs/plan.txt', null), 'docs/plan_2.txt');
        assert.equal(page.uniqueFileName('docs/.env', null), 'docs/.env_2');
        assert.equal(page.uniqueFileName('x.tar.gz', null), 'x_2.tar.gz');
        assert.equal(page.uniqueFileName('docs', null), 'docs_2');
        assert.equal(page.uniqueFolderName('v1.2', null), 'v1.2_2');
        assert.equal(page.uniqueFolderName('v1.2', v12), 'v1.2');
        assert.equal(page.uniqueFolderName('a.txt', null), 'a.txt_2');
    });
    it('leaves the name of a file and of a folder to itself', function () {
        const page = make_page({'a.txt': '', 'docs/plan.txt': ''});
        assert.equal(page.uniqueFileName('A.TXT', null, page.file('a.txt')), 'A.TXT');
        assert.equal(page.uniqueFolderName('Docs', null, page.S.folders[0]), 'Docs');
    });
    it('leaves a file in its place that is not renamed or moved, with another of nearly its name beside it', function () {
        const page = make_page({'a.txt': '', 'A.txt': ''});
        page.placeFile(page.file('a.txt'), 'a.txt', null);
        assert.deepEqual(page.names(), ['a.txt', 'A.txt']);
        page.placeFile(page.file('a.txt'), 'A.txt', null);
        assert.deepEqual(page.names(), ['A_2.txt', 'A.txt']);
    });
    it('takes no name that the tree would not show', function () {
        const page = make_page({});
        page.S.files.push({id: 'body', name: 'README.md', folderId: '__system__', _system: true});
        assert.equal(page.uniqueFileName('README.md', null), 'README_2.md');
        assert.equal(page.uniqueFolderName('apps', null), 'apps_2');
        page.NOTE = null;
        assert.equal(page.uniqueFolderName('apps', null), 'apps');
    });
});

describe('fs.html, bytes', function () {
    it('gives back every byte of a file, whatever it is', async function () {
        const page = make_page({});
        const items = [
            ['a.txt', '', {content: ''}],
            ['a.txt', 'efbbbf610d0a62', {content: 'a\r\nb', has_bom: true}],
            ['a.txt', 'cff0e8e2e5f2', {content: 'Привет', encoding: 'windows-1251', original: 'data:;base64,z/Do4uXy'}],
            ['a.docx', '504b030414000600ff', {content: 'data:;base64,UEsDBBQABgD/', binary: true, mime: 'application/octet-stream'}],
            ['a.png', '61', {content: 'data:;base64,YQ==', binary: true, mime: 'application/octet-stream'}],
        ];
        for (const [name, hex, expected] of items) {
            const data = await page.readFile(new Blob([Buffer.from(hex, 'hex')]), name);
            assert.deepEqual({...data}, expected);
            assert.equal(Buffer.from(page.fileData(data)).toString('hex'), hex);
        }
        assert.equal(page.fileData({content: 'data:', binary: true}).length, 0);
    });
});

// `answer(status, text)` answers the oldest request, null loses its connection, 'no answer' lets its time run out.
// `sent()` gives what was sent since it was asked last. `close()` tells whether the page asked before it was closed.
function make_page(texts)
{
    const listeners = {};
    const waiting = [];
    let sent = [];
    const folders = Array.from(new Set(Object.keys(texts).map(v => path.dirname(v)).filter(v => v !== '.'))).map(v => ({id: `folder ${v}`, name: v, parentId: null}));
    const files = Object.entries(texts).map(v => ({id: v[0], name: path.basename(v[0]), folderId: v[0].includes('/') ? `folder ${path.dirname(v[0])}` : null, content: v[1]}));
    let ids = 0;
    const page = vm.createContext({
        AbortSignal: {timeout: v => page.limits.push(v)},
        Blob: Sent, Date, FormData: Form, URLSearchParams, clearTimeout, setTimeout,
        S: {files, folders},
        TextDecoder, TextEncoder, Uint8Array, atob,
        app_fetch: fetch_later,
        blobToDataURL: async v => `data:;base64,${Buffer.from(await v.arrayBuffer()).toString('base64')}`,
        fileById: v => files.find(vv => vv.id === v) || null,
        fileBytes: v => v.content.length,
        fileIsBinary: v => v.endsWith('.png'),
        guessMime: () => 'application/octet-stream',
        headerRenaming: false,
        limits: [],
        loaded: [],
        location: {search: '?note=20261222_101500'},
        mimeForName: () => 'text/plain',
        renamingFolderId: null,
        renamingId: null,
        renderAll: () => {},
        renderFooter: () => {},
        showToast: v => page.toasts.push(v),
        textBytes: v => v.length,
        toasts: [],
        uid: () => `id${++ids}`,
        window: {addEventListener: add_listener},
    });
    vm.runInContext(shared, page);
    vm.runInContext(script, page);
    page.notePushSettings = function () {};
    page.noteFetchContent = function (f) {
        page.loaded.push(f._path);
    };
    page.noteIndex = Object.fromEntries(files.map(v => [v.id, {path: v.id, content: v.content}]));
    return Object.assign(page, {
        file: v => files.find(vv => vv.name === v),
        names: () => files.map(v => v.name),
        folder_ids: () => Object.fromEntries(folders.map(v => [v.name, v.id])),
        add: function (name, content, i = files.length) {
            const f = {id: `new ${name}`, content};
            page.placeFile(f, name, null);
            files.splice(i, 0, f);
            page.noteScheduleSave();
        },
        rename: function (name, to) {
            page.placeFile(page.file(name), to, null);
            page.noteScheduleSave();
        },
        remove: function (name) {
            files.splice(files.indexOf(page.file(name)), 1);
            page.noteScheduleSave();
        },
        type: function (name, content) {
            page.file(name).content = content;
            page.noteScheduleSave();
        },
        sent: function () {
            const out = sent;
            sent = [];
            return out;
        },
        answer: async function (status, text = '') {
            const {resolve, reject} = waiting.shift();
            if (status === 'no answer') {
                reject(new DOMException('signal timed out', 'TimeoutError'));
            }
            else if (status) {
                resolve({ok: status < 300, status, json: async () => JSON.parse(text), arrayBuffer: () => bytes_of(text)});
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

    function fetch_later(url, {method = 'GET', body, keepalive}) {
        sent.push([method, url.split('/').pop(), body?.text ?? body, keepalive && 'keepalive'].filter(Boolean).join(' '));
        return new Promise((resolve, reject) => waiting.push({resolve, reject}));
    }
}

// A blob and a form whose text can be read at once.
class Sent
{
    constructor(parts) {
        this.text = parts.map(v => new TextDecoder('utf-8', {ignoreBOM: true}).decode(v)).join('');
    }
    arrayBuffer() {
        return bytes_of(this.text);
    }
}

class Form
{
    append(name, blob) {
        this.text = blob.text;
    }
}

async function bytes_of(text)
{
    return new TextEncoder().encode(text).buffer;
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
