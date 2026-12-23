const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// The page's own script runs here whole, over a server in memory and as much of a browser as it asks for.
const html = fs.readFileSync(`${__dirname}/demo-browser.html`, 'utf8');
const script = html.slice(html.lastIndexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));
const shared = ['app-fetch', 'decode-text', 'in-turn', 'keep-line-ends', 'server-message'].map(v => fs.readFileSync(`${__dirname}/js/${v}.js`, 'utf8')).join('\n');

describe('demo-browser.html', function () {
    const changes = [
        {name: 'a refresh', request: 'GET A', change: v => v.press('refresh-note')},
        {name: 'an upload', request: 'POST A', change: v => v.upload('up.txt'), opened_path: 'up.txt'},
        {name: 'a rename', request: 'PATCH A x.txt', change: v => v.rename('y.txt'), opened_path: 'y.txt', saved_path: 'y.txt'},
        {name: 'a new file', request: 'PUT A new.txt?overwrite=0', change: v => v.make_file('new.txt'), opened_path: 'new.txt'},
        {name: 'a delete', request: 'DELETE A x.txt', change: v => v.press('delete-file'), opened_path: 'README.md'},
    ];
    for (const {name, request, change, opened_path = 'x.txt', saved_path = 'x.txt'} of changes) {
        it(`keeps what is typed during ${name}`, async function () {
            const page = await make_page({A: {'x.txt': 'one'}});
            await page.open('x.txt');
            const gate = page.hold(request);
            change(page);
            await page.rest();
            page.type('one two');
            await gate.open();
            assert.equal(page.text(), 'one two');
            await page.save();
            assert.equal(page.disk.A[saved_path], 'one two');
            assert.equal(page.names().includes(saved_path), true);
        });
        it(`opens the right file after ${name}, and leaves another one that was opened since`, async function () {
            for (const is_other_opened of [false, true]) {
                const page = await make_page({A: {'x.txt': 'one', 'z.txt': 'Z'}});
                await page.open('x.txt');
                const gate = page.hold(request);
                change(page);
                await page.rest();
                if (is_other_opened) {
                    await page.open('z.txt');
                }
                await gate.open();
                assert.equal(page.path(), is_other_opened ? 'z.txt' : opened_path);
            }
        });
        it(`leaves the note alone that was chosen during ${name}`, async function () {
            const page = await make_page({A: {'x.txt': 'one'}, B: {'README.md': 'B', 'x.txt': 'B', 'y.txt': 'B', 'up.txt': 'B', 'new.txt': 'B'}});
            await page.open('x.txt');
            const gate = page.hold(request);
            change(page);
            await page.rest();
            await page.choose('B');
            page.type('B typed');
            await gate.open();
            assert.deepEqual([page.at('note-select').value, page.path(), page.text(), page.names().length], ['B', 'README.md', 'B typed', 5]);
        });
    }
    it('asks before a text that is not saved gives way', async function () {
        const page = await make_page({A: {'README.md': 'A', 'x.txt': 'one', 'z.txt': 'Z'}, B: {}});
        await page.open('x.txt');
        page.type('one two');
        page.says_yes = false;
        await page.open('README.md');
        await page.open('z.txt');
        await page.choose('B');
        await page.press('refresh-note');
        assert.equal(page.questions.length, 4);
        assert.deepEqual([page.at('note-select').value, page.path(), page.text()], ['A', 'x.txt', 'one two']);
        page.says_yes = true;
        for (const [name, text] of [['README.md', 'A'], ['z.txt', 'Z']]) {
            await page.open(name);
            assert.deepEqual([page.path(), page.text(), page.at('file-meta').classList.contains('dirty')], [name, text, false]);
            page.type('typed');
        }
    });
    it('shows the note chosen last, whichever answer comes first', async function () {
        for (const is_gone of [false, true]) {
            const page = await make_page({A: {}, B: {'README.md': 'B'}, C: {'README.md': 'C'}});
            const gate = page.hold('GET B', 'request');
            await page.choose('B');
            await page.choose('C');
            if (is_gone) {
                delete page.disk.B;
            }
            await gate.open();
            assert.deepEqual([page.at('note-select').value, page.text(), page.location.search, page.at('toast').textContent], ['C', 'C', '?note=C', '']);
        }
    });
    it('opens a note again with what was saved in it last', async function () {
        const page = await make_page({A: {'README.md': 'one'}, B: {}});
        const gate = page.hold('GET A');
        await page.upload('up.txt'); // the list that it asks for has the text of before the save
        page.type('one two');
        await page.save();
        await page.choose('B');
        assert.equal(page.at('note-select').value, 'B');
        await page.choose('A');
        await gate.open();
        assert.deepEqual([page.text(), page.disk.A['README.md']], ['one two', 'one two']);
    });
    it('lets nobody use the note before while the chosen one is on its way', async function () {
        const page = await make_page({A: {'x.txt': 'A'}, B: {'x.txt': 'B'}});
        const file_gate = page.hold('GET A x.txt');
        const gate = page.hold('GET B');
        page.at('editor').has_keys = true;
        await page.open('x.txt');
        await page.choose('B');
        assert.equal(page.at('editor').has_keys, false);
        for (const [v, names, is_away] of [[null, [], true], [file_gate, [], true], [gate, ['README.md', 'x.txt'], false]]) {
            await v?.open();
            assert.deepEqual([page.names(), page.is_covered(), page.at('workspace').inert], [names, is_away, is_away]);
        }
    });
    it('goes back to the note before when the chosen one does not open, and lists what was sent to it since', async function () {
        const page = await make_page({A: {'README.md': 'A', 'x.txt': 'A'}, B: {}});
        const upload_gate = page.hold('POST A');
        const gate = page.hold('GET B', 'request');
        delete page.disk.B;
        page.upload('up.txt');
        await page.choose('B');
        await upload_gate.open();
        await gate.open();
        assert.deepEqual([page.at('note-select').value, page.path(), page.names(), page.is_covered()], ['A', 'up.txt', ['README.md', 'up.txt', 'x.txt'], false]);
        assert.equal(page.at('toast').textContent, 'Not Found');
    });
    it('stays with the note it shows when another choice is refused', async function () {
        const page = await make_page({A: {'README.md': 'A', 'x.txt': 'A'}, B: {}, C: {}});
        const gate = page.hold('GET B');
        page.type('A typed');
        await page.choose('B');
        page.says_yes = false;
        await page.choose('C');
        for (const v of [null, gate]) {
            await v?.open();
            assert.deepEqual([page.at('note-select').value, page.text(), page.names(), page.is_covered()], ['A', 'A typed', ['README.md', 'x.txt'], false]);
        }
    });
    it('keeps everything when the note it shows is chosen again', async function () {
        const page = await make_page({A: {'README.md': 'A', 'x.txt': 'X'}, B: {}});
        await page.open('x.txt');
        page.type('X typed');
        const gate = page.hold('GET B');
        await page.choose('B');
        await page.choose('A');
        for (const v of [null, gate]) {
            await v?.open();
            assert.deepEqual([page.at('note-select').value, page.path(), page.text(), page.is_covered()], ['A', 'x.txt', 'X typed', false]);
        }
        assert.equal(page.questions.length, 1);
    });
    it('opens and changes a note whose uid is the name of a folder', async function () {
        const uid = '20261201_100000-50% #1';
        const page = await make_page({A: {'README.md': 'A'}, [uid]: {'README.md': 'one', 'x.txt': 'X'}}, `?note=${encodeURIComponent(uid)}`);
        assert.deepEqual([page.at('note-select').value, page.text(), page.at('storage-note').textContent], [uid, 'one', `/r/${uid}/ · README.md + files/`]);
        page.type('two');
        await page.save();
        await page.open('x.txt');
        page.type('Y');
        await page.save();
        await page.upload('z.txt');
        assert.deepEqual(page.disk, {A: {'README.md': 'A'}, [uid]: {'README.md': 'two', 'x.txt': 'Y', 'z.txt': 'z.txt'}});
    });
    it('says that the note of a link is not there', async function () {
        const page = await make_page({A: {'README.md': 'A'}}, '?note=gone');
        assert.equal(page.text(), 'A');
        assert.match(page.at('toast').textContent, /not there any more/);
    });
    it('sends all files to the note that is chosen when they are sent', async function () {
        const page = await make_page({A: {}, B: {}});
        const gate = page.hold('GET B');
        page.choose('B');
        page.upload('1.txt', '2.txt', '3.txt');
        page.make_file('new.txt');
        await page.choose('A');
        await gate.open();
        assert.deepEqual(page.disk, {A: {}, B: {'1.txt': '1.txt', '2.txt': '2.txt', '3.txt': '3.txt', 'new.txt': ''}});
    });
    it('keeps the files and the name chosen next while the ones before are on their way', async function () {
        const page = await make_page({A: {}});
        const gates = [page.hold('POST A'), page.hold('PUT A 1.txt?overwrite=0')];
        page.upload('a.txt');
        page.make_file('1.txt');
        await page.rest();
        page.at('upload-files').files = [new File([], 'b.txt')];
        page.at('new-file-path').value = '2.txt';
        await gates[0].open();
        await gates[1].open();
        assert.deepEqual([page.at('upload-files').files.length, page.at('new-file-path').value], [1, '2.txt']);
        await page.press('upload-button');
        await page.press('new-file-button');
        assert.deepEqual([page.at('upload-files').files.length, page.at('new-file-path').value], [0, '']);
        assert.deepEqual(page.names(), ['README.md', '1.txt', '2.txt', 'a.txt', 'b.txt']);
    });
    it('opens README.md when it was chosen while an upload or its list was on its way', async function () {
        for (const request of ['POST A', 'GET A']) {
            const page = await make_page({A: {'README.md': 'A', 'x.txt': 'X'}});
            await page.open('x.txt');
            const gate = page.hold(request);
            await page.upload('up.txt');
            await page.open('README.md');
            await gate.open();
            assert.deepEqual([page.path(), page.text(), page.names()], ['README.md', 'A', ['README.md', 'up.txt', 'x.txt']]);
        }
    });
    it('lists the files that were uploaded before one that failed', async function () {
        const page = await make_page({A: {}});
        page.failing_path = '2.txt';
        await page.upload('1.txt', '2.txt', '3.txt');
        assert.deepEqual(page.names(), ['README.md', '1.txt']);
        assert.equal(page.at('toast').textContent, 'No space left');
    });
    it('sends a file above 5 MB in chunks, and drops them when one fails', async function () {
        const page = await make_page({A: {}});
        page.at('upload-files').files = [new File([new Uint8Array(11*1024*1024)], 'film.bin')];
        page.failing_path = 'chunk/1';
        await page.press('upload-button');
        assert.deepEqual([page.at('toast').textContent, page.disk.A, page.uploads.size], ['No space left', {}, 0]);
        page.failing_path = null;
        await page.press('upload-button');
        assert.deepEqual([page.disk.A, page.uploads.size], [{'film.bin': '5242880 5242880 1048576'}, 0]);
    });
    it('asks before a new file takes the place of one that is not listed yet', async function () {
        const page = await make_page({A: {}});
        page.disk.A['plan.txt'] = 'all I planned';
        page.says_yes = false;
        await page.make_file('plan.txt');
        assert.equal(page.disk.A['plan.txt'], 'all I planned');
        page.says_yes = true;
        await page.make_file('plan.txt');
        assert.equal(page.disk.A['plan.txt'], '');
        await page.make_file('free.txt');
        assert.equal(page.questions.length, 2);
    });
    it('does not offer to replace a folder with a new file', async function () {
        const page = await make_page({A: {'docs/x.txt': 'X'}});
        await page.make_file('docs');
        assert.deepEqual([page.questions, page.at('toast').textContent], [[], 'A directory exists at the requested path']);
    });
    it('sends the saves of one file one after another', async function () {
        const page = await make_page({A: {'README.md': 'one'}});
        const gate = page.hold('PATCH A', 'request');
        page.type('one two');
        await page.save();
        page.type('one two three');
        await page.save();
        await gate.open();
        assert.equal(page.disk.A['README.md'], 'one two three');
        assert.equal(page.at('save-button').disabled, true);
    });
    it('gives up a save that gets no answer, and the text can be saved again', async function () {
        const page = await make_page({A: {'README.md': 'one'}});
        page.hold('PATCH A', 'request');
        page.type('one two');
        await page.save();
        await page.pass_time_limit();
        assert.deepEqual([page.at('toast').textContent, page.at('save-button').disabled], ['The server does not answer.', false]);
        await page.save();
        assert.deepEqual([page.at('toast').textContent, page.disk.A['README.md']], ['Saved.', 'one two']);
    });
    it('saves under the new name while a file is being renamed', async function () {
        const page = await make_page({A: {'x.txt': 'one'}});
        await page.open('x.txt');
        const gate = page.hold('PATCH A x.txt');
        page.rename('y.txt');
        await page.rest();
        page.type('one two');
        await page.save();
        await gate.open();
        assert.deepEqual(page.disk.A, {'y.txt': 'one two'});
        assert.deepEqual([page.path(), page.text(), page.at('save-button').disabled], ['y.txt', 'one two', true]);
    });
    it('opens a renamed file again with what was saved in it last', async function () {
        const page = await make_page({A: {'x.txt': 'one', 'z.txt': 'Z'}});
        await page.open('x.txt');
        const rename_gate = page.hold('PATCH A x.txt');
        const save_gate = page.hold('PUT A y.txt', 'request');
        page.rename('y.txt');
        await page.rest();
        page.type('one two');
        await page.save();
        await rename_gate.open();
        await page.open('z.txt');
        await page.open('y.txt');
        await save_gate.open();
        assert.deepEqual([page.path(), page.text(), page.disk.A['y.txt']], ['y.txt', 'one two', 'one two']);
    });
    it('makes a file empty before it saves what was typed in it since', async function () {
        const page = await make_page({A: {'x.txt': 'one'}});
        await page.open('x.txt');
        const gate = page.hold('PUT A x.txt', 'request');
        await page.make_file('x.txt');
        page.type('one two');
        await page.save();
        await gate.open();
        assert.deepEqual([page.text(), page.disk.A['x.txt']], ['one two', 'one two']);
    });
    it('keeps on the screen what is saved while a refresh is on its way', async function () {
        const page = await make_page({A: {'README.md': 'one'}});
        page.type('one two');
        const gate = page.hold('GET A');
        page.press('refresh-note');
        await page.save();
        await gate.open();
        assert.deepEqual([page.text(), page.disk.A['README.md'], page.at('save-button').disabled], ['one two', 'one two', true]);
    });
    it('reads a text after the save of it that is on its way, and no other text waits for that', async function () {
        for (const [name, request] of [['README.md', 'PATCH A'], ['x.txt', 'PUT A x.txt']]) {
            const page = await make_page({A: {'README.md': 'one', 'x.txt': 'one', 'z.txt': 'Z'}});
            await page.open(name);
            const gate = page.hold(request, 'request');
            page.type('one two');
            await page.save();
            await page.open('z.txt');
            assert.equal(page.text(), 'Z');
            await page.open(name);
            assert.equal(page.is_covered(), true);
            await gate.open();
            assert.deepEqual([page.path(), page.text(), page.is_covered()], [name, 'one two', false]);
        }
    });
    it('covers the text until the file that was opened last is there', async function () {
        const page = await make_page({A: {'x.txt': 'X'}});
        const gate = page.hold('GET A x.txt');
        page.open('README.md');
        await page.open('x.txt');
        assert.equal(page.is_covered(), true);
        await gate.open();
        assert.deepEqual([page.path(), page.text(), page.is_covered()], ['x.txt', 'X', false]);
    });
    it('gives a text back with the line ends and the mark it had', async function () {
        const page = await make_page({A: {'README.md': 'a\r\nb', 'x.csv': '\uFEFFa\r\nb\nc\r\n'}});
        assert.equal(page.at('save-button').disabled, true);
        page.type('a\nb\nc');
        await page.save();
        assert.equal(page.disk.A['README.md'], 'a\r\nb\r\nc');
        await page.open('x.csv');
        assert.equal(page.questions.length, 0);
        page.type('a\nb\nc\nd');
        await page.save();
        assert.equal(page.disk.A['x.csv'], '\uFEFFa\r\nb\nc\r\nd');
        page.type('b\nd');
        await page.save();
        page.type('x\nb\nd');
        await page.save();
        assert.equal(page.disk.A['x.csv'], '\uFEFFx\r\nb\r\nd');
    });
    it('lets a text that is not in UTF-8 be read, not changed', async function () {
        const page = await make_page({A: {'old.txt': Buffer.from('cff0e8e2e5f2', 'hex'), 'x.txt': 'one', 'data.txt': Buffer.from([1, 0, 255, 254])}});
        await page.open('old.txt');
        assert.deepEqual([page.text(), page.at('editor').readOnly], ['Привет', true]);
        assert.match(page.at('file-meta').textContent, /read only.*windows-1251/);
        await page.open('data.txt');
        assert.equal(page.text(), null);
        await page.open('x.txt');
        assert.deepEqual([page.text(), page.at('editor').readOnly], ['one', false]);
    });
    it('lists each file below its own folder', async function () {
        const page = await make_page({A: {'n10.txt': '', 'n9.txt': '', 'a-b.txt': '', 'a-b/x.txt': '', 'a/x.txt': '', 'a/B/y.txt': '', 'A/x.txt': ''}});
        assert.deepEqual(page.rows(), ['README.md', 'files/', 'A/', 'x.txt', 'a/', 'B/', 'y.txt', 'x.txt', 'a-b/', 'x.txt', 'a-b.txt', 'n9.txt', 'n10.txt']);
    });
});

// `disk` = {note: {path: text or bytes}}. Each request is named as in 'PUT A x.txt'.
async function make_page(disk, search = '?note=A')
{
    const elements = Array.from(html.matchAll(/<\w+[^>]* id="([^"]+)"[^>]*>/g)).map(v => make_element(v[1], v[0].match(/ class="([^"]*)"/)?.[1]));
    const element_by_id = Object.fromEntries(elements.map(v => [v.id, v]));
    const holds = [];
    const limits = [];
    const page = vm.createContext({
        AbortSignal: {timeout: () => limits[limits.push(new AbortController()) - 1].signal},
        Blob, FormData, TextDecoder, URL, URLSearchParams,
        Option: function (text, value) {
            return {text, value};
        },
        clearTimeout: () => {},
        confirm: function (message) {
            page.questions.push(message);
            return page.says_yes;
        },
        console: {error: () => {}},
        document: {
            createElement: () => make_element(),
            querySelectorAll: v => (v === '[id]') ? elements : [],
        },
        fetch,
        history: {replaceState: (_, __, url) => page.location = new URL(url)},
        location: new URL(`http://notes.localhost/demo-browser.html${search}`),
        navigator: {},
        setTimeout: () => {},
        window: {addEventListener: () => {}},
        // For the tests.
        at: v => element_by_id[v],
        choose: function (note_uid) {
            element_by_id['note-select'].value = note_uid;
            element_by_id['note-select'].fire('change');
            return rest();
        },
        disk,
        failing_path: null,
        // Until it is opened, the next request of this name does not come through or, by itself, its answer.
        hold: function (name, what = 'answer') {
            const {promise, resolve} = Promise.withResolvers();
            holds.push({name, what, promise});
            return {open: () => resolve() || rest()};
        },
        is_covered: () => !element_by_id.loading.classList.contains('hidden'),
        make_file: function (path) {
            element_by_id['new-file-path'].value = path;
            return page.press('new-file-button');
        },
        names: () => page.rows().filter(v => !v.endsWith('/')),
        open: function (name) {
            element_by_id.tree.children.find(v => v.children[1]?.textContent === name).fire('click');
            return rest();
        },
        pass_time_limit: function () {
            for (const v of limits) {
                v.abort(new DOMException('signal timed out', 'TimeoutError'));
            }
            return rest();
        },
        path: () => element_by_id['file-path'].textContent.replace('files/', ''),
        press: function (id) {
            element_by_id[id].fire('click');
            return rest();
        },
        questions: [],
        rename: function (path) {
            element_by_id['rename-path'].value = path;
            return page.press('rename-button');
        },
        rest,
        rows: () => element_by_id.tree.children.map(v => v.children.at(v.children.length === 3 ? 1 : 0).textContent),
        save: () => page.press('save-button'),
        says_yes: true,
        text: () => element_by_id.editor.classList.contains('hidden') ? null : element_by_id.editor.value,
        type: function (text) {
            element_by_id.editor.value = text;
            element_by_id.editor.fire('input');
        },
        upload: function (...names) {
            element_by_id['upload-files'].files = names.map(v => new File([v], v));
            return page.press('upload-button');
        },
        uploads: new Map(),
    });
    vm.runInContext(shared, page);
    vm.runInContext(script, page);
    await rest();
    return page;

    // All that can happen has happened, but for what is held.
    async function rest() {
        for (let i = 0; i < 30; ++i) {
            await new Promise(setImmediate);
        }
    }

    async function fetch(url, {method = 'GET', body, signal} = {}) {
        if (url.startsWith('/api/v1/files/upload/')) {
            return answer_upload(method, url.slice('/api/v1/files/upload/'.length), body);
        }
        const [, note_uid, path] = decodeURIComponent(url.split('?')[0]).match(/\/notes(?:\/([^/]+)(?:\/files\/?(.*))?)?$/);
        const name = [method, note_uid, path && path + new URL(url, page.location).search].filter(Boolean).join(' ');
        const i = holds.findIndex(v => v.name === name);
        const [held] = (i === -1) ? [] : holds.splice(i, 1);
        if (held?.what === 'request') {
            await Promise.race([held.promise, new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))]);
        }
        const response = await answer(method, note_uid, path, url.endsWith('?overwrite=0'), body);
        await held?.promise;
        return response;
    }

    // Of a chunk its size is kept, and the file is a list of them.
    function answer_upload(method, path, body) {
        const [upload_id, action, chunk_index] = path.split('/');
        const upload = page.uploads.get(upload_id);
        if (`${action}/${chunk_index}` === page.failing_path) {
            return Response.json({error: 'No space left'}, {status: 507});
        }
        if (upload_id === 'start') {
            page.uploads.set('u1', {filename: JSON.parse(body).filename, sizes: []});
            return Response.json({upload_id: 'u1'});
        }
        if (action === 'chunk') {
            upload.sizes[chunk_index] = body.get('chunk').size;
            return Response.json({});
        }
        page.uploads.delete(upload_id);
        if (method === 'DELETE') {
            return new Response('');
        }
        const {note_uid} = JSON.parse(body);
        disk[note_uid][upload.filename] = upload.sizes.join(' ');
        return Response.json(file_item(note_uid, upload.filename));
    }

    async function answer(method, note_uid, path, is_new, body) {
        const texts = disk[note_uid];
        if (!note_uid) {
            return Response.json({items: Object.keys(disk).map(note_item)});
        }
        if (!texts || (path && method !== 'PUT' && !(path in texts))) {
            return new Response('Not Found', {status: 404});
        }
        if (path === undefined && method === 'PATCH') {
            texts['README.md'] = JSON.parse(body).body;
            return new Response(null, {status: 204});
        }
        if (path === undefined) {
            return Response.json(note_item(note_uid));
        }
        switch (method) {
        case 'POST':
        case 'PUT':
            const file = body.get('file');
            path ||= file.name;
            if (path === page.failing_path) {
                return Response.json({error: 'No space left'}, {status: 507});
            }
            if (is_new && path in texts) {
                return new Response('A file exists at the requested path', {status: 409});
            }
            if (Object.keys(texts).some(v => v.startsWith(`${path}/`))) {
                return new Response('A directory exists at the requested path', {status: 409});
            }
            texts[path] = Buffer.from(await file.arrayBuffer()).toString();
            return Response.json(file_item(note_uid, path));
        case 'PATCH':
            texts[JSON.parse(body).path] = texts[path];
            delete texts[path];
            return Response.json(file_item(note_uid, JSON.parse(body).path));
        case 'DELETE':
            delete texts[path];
            return new Response('');
        default:
            return new Response(texts[path]);
        }
    }

    function note_item(uid) {
        const paths = Object.keys(disk[uid]).filter(v => v !== 'README.md');
        return {uid, body: disk[uid]['README.md'] || '', prefix: `/r/${encodeURIComponent(uid)}/`, files: paths.map(v => file_item(uid, v))};
    }

    function file_item(note_uid, path) {
        return {path, url: `/api/v1/notes/${encodeURIComponent(note_uid)}/files/${encodeURIComponent(path)}`, mime: 'text/plain', size: disk[note_uid][path].length};
    }
}

function make_element(id = '', class_names = '')
{
    const names = new Set(class_names.split(' '));
    const handlers = {};
    let value = '';
    const out = {
        id,
        addEventListener: (name, fn) => handlers[name] = fn,
        append: (...args) => out.children.push(...args),
        blur: () => out.has_keys = false,
        appendChild: v => out.children.push(v),
        children: [],
        classList: {
            add: v => names.add(v),
            contains: v => names.has(v),
            remove: v => names.delete(v),
            toggle: (v, is_on) => is_on ? names.add(v) : names.delete(v),
        },
        disabled: false,
        fire: v => out.disabled || handlers[v](),
        replaceChildren: (...args) => out.children = args,
        style: {setProperty: () => {}},
        textContent: '',
        files: [],
        get value() {
            return value;
        },
        // As a textarea does, and a field of files.
        set value(text) {
            value = (id === 'editor') ? text.replace(/\r\n?/g, '\n') : text;
            out.files = [];
        },
    };
    return out;
}
