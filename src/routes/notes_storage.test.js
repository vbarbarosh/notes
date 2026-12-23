const assert = require('assert');
const cache_api_notes_invalidate = require('../helpers/cache_api_notes_invalidate');
const fs = require('fs/promises');
const path = require('path');
const test_server = require('../helpers/test_server');

const NOTE_UID = '20260718_120000';

describe('notes on the disk', function () {
    let app;
    let notes_root;

    beforeEach(async function () {
        app = await test_server(require('./notes'));
        notes_root = path.join(app.user_dir, 'notes');
        await write_note(notes_root, NOTE_UID, 'Test note\n');
    });

    afterEach(() => app.close());

    it('gives notes made in one second a folder each', async function () {
        const texts = ['one', 'two', 'three', 'four'];
        const responses = await Promise.all(texts.map(v => app.send_json('POST', '/api/v1/notes', {body: v})));
        const uids = await Promise.all(responses.map(v => v.json().then(vv => vv.uid)));

        assert.equal(new Set(uids).size, texts.length);
        assert.deepEqual(await Promise.all(uids.map(v => read_text(notes_root, v))), texts.map(v => `${v}\n`));
        assert.deepEqual(await fs.readdir(path.join(app.user_dir, 'temp-uploads')), []);
    });

    it('keeps in the trash everything deleted within one second', async function () {
        const files_root = path.join(notes_root, NOTE_UID, 'files');
        for (const text of ['first', 'second']) {
            await fs.mkdir(files_root, {recursive: true});
            await fs.writeFile(path.join(files_root, 'a.txt'), text);
            assert.equal((await app.send_json('DELETE', `/api/v1/notes/${NOTE_UID}/files/a.txt`)).status, 200);
        }
        assert.equal((await app.send_json('DELETE', `/api/v1/notes/${NOTE_UID}`)).status, 200);
        assert.deepEqual(await fs.readdir(notes_root), []);

        const trash_root = path.join(app.user_dir, 'trash-bin');
        const names = (await fs.readdir(trash_root, {recursive: true})).filter(v => /a\.txt$|README\.md$/.test(v));
        const texts = await Promise.all(names.map(v => fs.readFile(path.join(trash_root, v), 'utf8')));
        assert.deepEqual(texts.sort(), ['Test note\n', 'first', 'second']);
    });

    it('shows the other notes when one entry can not be read', async function () {
        await write_note(notes_root, '20260719_120000', 'Second note\n');
        await fs.writeFile(path.join(notes_root, '.DS_Store'), 'x');
        await fs.writeFile(path.join(notes_root, 'stray.txt'), 'x');
        await fs.mkdir(path.join(notes_root, 'not a note'));
        await fs.mkdir(path.join(notes_root, '20260720_120000'));
        await fs.writeFile(path.join(notes_root, '20260719_120000', 'files'), 'not a folder');
        const files_dir = path.join(notes_root, NOTE_UID, 'files');
        await fs.mkdir(files_dir);
        await fs.writeFile(path.join(files_dir, 'a.txt'), 'x');
        await fs.writeFile(path.join(files_dir, 'back\\slash.txt'), 'x');
        await fs.symlink('/nowhere', path.join(files_dir, 'link'));

        const response = await app.send_json('GET', '/api/v1/notes');
        assert.equal(response.status, 200);
        const {items} = await response.json();
        assert.deepEqual(items.map(v => [v.uid, v.body]), [
            ['20260720_120000', ''],
            ['20260719_120000', 'Second note\n'],
            [NOTE_UID, 'Test note\n'],
        ]);
        assert.deepEqual(items[2].files.map(v => v.path), ['a.txt']);
    });

    it('saves the text of a note which has lost its README.md', async function () {
        await fs.mkdir(path.join(notes_root, '20260720_120000'));
        await fs.mkdir(path.join(notes_root, 'not a note'));

        assert.equal((await app.send_json('PATCH', '/api/v1/notes/20260720_120000', {body: 'typed'})).status, 204);
        assert.equal(await read_text(notes_root, '20260720_120000'), 'typed\n');
        assert.equal((await app.send_json('PATCH', '/api/v1/notes/not%20a%20note', {body: 'typed'})).status, 404);
    });

    it('takes a text of 1 MB, and says why it takes no longer one', async function () {
        const url = `/api/v1/notes/${NOTE_UID}`;
        const longest = 'a'.repeat(1024*1024);
        assert.equal((await app.send_json('PATCH', url, {body: `  ${longest}\n\n`})).status, 204);
        assert.equal(await read_text(notes_root, NOTE_UID), `${longest}\n`);

        const too_long = 'ж'.repeat(512*1024 + 1);
        for (const [method, address] of [['PATCH', url], ['POST', '/api/v1/notes']]) {
            const response = await app.send_json(method, address, {body: too_long});
            assert.deepEqual([response.status, await response.json()], [413, {error: 'The text is longer than 1 MB: attach it as a file'}]);
        }
        assert.equal(await read_text(notes_root, NOTE_UID), `${longest}\n`);
        assert.deepEqual(await fs.readdir(notes_root), [NOTE_UID]);
    });

    it('takes a text for a text only, and says how to send one', async function () {
        for (const [method, address] of [['PATCH', `/api/v1/notes/${NOTE_UID}`], ['POST', '/api/v1/notes']]) {
            for (const body of [undefined, {}, [], {body: null}, {body: 5}, {body: {text: 'typed'}}, {body: ['typed']}]) {
                const response = await app.send_json(method, address, body);
                assert.deepEqual([response.status, await response.json()], [400, {error: 'The text is missing: send it as JSON, {"body": "…"}'}]);
            }
            const response = await fetch(`${app.base_url}${address}`, {method, body: 'typed'}); // as plain text
            assert.deepEqual([response.status, await response.json()], [400, {error: 'The text is missing: send it as JSON, {"body": "…"}'}]);
        }
        assert.equal(await read_text(notes_root, NOTE_UID), 'Test note\n');
        assert.deepEqual(await fs.readdir(notes_root), [NOTE_UID]);
    });

    // What is kept for a file has a longer name than the file: `<name>.json`.
    it('changes, moves and deletes a file with the longest name a disk takes', async function () {
        await fs.mkdir(path.join(app.user_dir, 'notes.meta', NOTE_UID, 'files'), {recursive: true});
        const files_root = path.join(notes_root, NOTE_UID, 'files');
        const [name, moved] = ['a', 'b'].map(v => `${v.repeat(251)}.txt`);
        const url = `/api/v1/notes/${NOTE_UID}/files`;
        assert.equal((await app.send_file('PUT', `${url}/${name}`, 'file', 'a.txt', 'first')).status, 201);
        assert.equal((await app.send_file('PUT', `${url}/${name}`, 'file', 'a.txt', 'second')).status, 200);
        assert.equal((await app.send_json('PATCH', `${url}/${name}`, {path: moved})).status, 200);
        assert.equal(await fs.readFile(path.join(files_root, moved), 'utf8'), 'second');
        assert.equal((await app.send_json('DELETE', `${url}/${moved}`)).status, 200);
        assert.deepEqual(await fs.readdir(files_root), []);

        const response = await app.send_file('PUT', `${url}/${name}t`, 'file', 'a.txt', 'third');
        assert.deepEqual([response.status, await response.json()], [400, {error: 'The name is too long: 255 bytes at most'}]);
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    it('says that a file to delete or to move is not there, wherever it would have been', async function () {
        const files_root = path.join(notes_root, NOTE_UID, 'files');
        await fs.mkdir(files_root);
        await fs.writeFile(path.join(files_root, 'a.txt'), 'x');
        for (const [method, body] of [['DELETE'], ['PATCH', {path: 'c.txt'}]]) {
            for (const name of ['b.txt', 'a.txt/b.txt', 'b'.repeat(300)]) {
                const response = await app.send_json(method, `/api/v1/notes/${NOTE_UID}/files/${name}`, body);
                assert.deepEqual([response.status, await response.text()], [404, 'File Not Found'], `${method} ${name}`);
            }
        }
        assert.deepEqual(await fs.readdir(files_root), ['a.txt']);
    });

    it('stores a file with a backslash in its name, and lists it', async function () {
        const response = await app.send_file('POST', `/api/v1/notes/${NOTE_UID}/files`, 'file', 'folder\\file.txt', 'x');
        assert.equal(response.status, 200);
        assert.equal((await response.json()).path, 'folder_file.txt');
        const {items} = await (await app.send_json('GET', '/api/v1/notes')).json();
        assert.deepEqual(items[0].files.map(v => v.path), ['folder_file.txt']);
    });

    it('stores a file under its own name when a dot is in front of it, whichever way it comes', async function () {
        const url = `/api/v1/notes/${NOTE_UID}/files`;
        const ways = {
            POST: v => app.send_file('POST', url, 'file', v, 'text'),
            PUT: v => app.send_file('PUT', `${url}/${v}`, 'file', 'x', 'text'),
            PATCH: v => app.send_file('PUT', `${url}/x`, 'file', 'x', 'text').then(() => app.send_json('PATCH', `${url}/x`, {path: v})),
        };
        for (const [method, send] of Object.entries(ways)) {
            for (const name of ['.env', '.config/.a/b.txt', '...']) {
                const response = await send(`${method}/${name}`);
                assert.equal(response.ok, true);
                const file = await response.json();
                assert.equal(file.path, `${method}/${name}`);
                assert.equal(await (await app.send_json('GET', file.url)).text(), 'text');
            }
        }
    });

    it('keeps no file of a request that it refuses', async function () {
        const files_root = path.join(notes_root, NOTE_UID, 'files');
        await fs.mkdir(path.join(files_root, 'docs'), {recursive: true});
        await fs.writeFile(path.join(files_root, 'a.txt'), 'first');
        const requests = [
            ['POST', '20260719_120000/files', 404],
            ['PUT', '20260719_120000/files/a.txt', 404],
            ['POST', `${NOTE_UID}/files?overwrite=1`, 400],
            ['PUT', `${NOTE_UID}/files/a.txt?overwrite=0`, 409],
            ['PUT', `${NOTE_UID}/files/a.txt/b.txt`, 409],
            ['PUT', `${NOTE_UID}/files/docs`, 409],
        ];
        for (const [method, url, status] of requests) {
            const response = await app.send_file(method, `/api/v1/notes/${url}`, 'file', 'a.txt', 'second');
            assert.equal(response.status, status, `${method} ${url}`);
        }
        assert.deepEqual(await app.read_temp_uploads(), []);
        assert.deepEqual(await fs.readdir(notes_root), [NOTE_UID]);
        assert.deepEqual((await fs.readdir(files_root)).sort(), ['a.txt', 'docs']);
        assert.equal(await fs.readFile(path.join(files_root, 'a.txt'), 'utf8'), 'first');
    });

    it('stores none of two files sent in one request', async function () {
        for (const [method, url] of [['POST', 'files'], ['PUT', 'files/a.txt']]) {
            const body = new FormData();
            for (const v of ['a.txt', 'b.txt']) {
                body.append('file', new Blob([v]), v);
            }
            const response = await fetch(`${app.base_url}/api/v1/notes/${NOTE_UID}/${url}`, {method, body});
            assert.deepEqual([response.ok, await response.json()], [false, {error: 'A request takes one file'}]);
        }
        assert.deepEqual(await app.read_temp_uploads(), []);
        assert.deepEqual(await fs.readdir(path.join(notes_root, NOTE_UID)), ['README.md']);
    });

    it('changes and deletes only the notes of the user', async function () {
        const others_root = path.join(app.user_dir, 'other', 'notes');
        await write_note(others_root, NOTE_UID, 'not yours\n');
        await fs.mkdir(path.join(app.user_dir, 'trash-bin'));

        for (const uid of [`../other/notes/${NOTE_UID}`, path.join(others_root, NOTE_UID), `./${NOTE_UID}`, '..', '.']) {
            const url = `/api/v1/notes/${encodeURIComponent(uid)}`;
            assert.equal((await app.send_json('PATCH', url, {body: 'overwritten'})).status, 404, uid);
            assert.equal((await app.send_json('DELETE', url)).status, 404, uid);
        }
        assert.equal(await read_text(others_root, NOTE_UID), 'not yours\n');
        assert.equal(await read_text(notes_root, NOTE_UID), 'Test note\n');
    });

    it('edits and deletes a note whose folder carries a name', async function () {
        await write_note(notes_root, '20260717_090000-alpha', 'Alpha\n');

        assert.equal((await app.send_json('PATCH', '/api/v1/notes/20260717_090000', {body: 'changed'})).status, 204);
        assert.equal(await read_text(notes_root, '20260717_090000-alpha'), 'changed\n');
        assert.equal((await app.send_json('DELETE', '/api/v1/notes/20260717_090000')).status, 200);
        assert.deepEqual(await fs.readdir(notes_root), [NOTE_UID]);
    });

    it('changes and deletes a copy of a note and never the note, and the other way round', async function () {
        const names = [NOTE_UID, `${NOTE_UID}-50% #1?`, `${NOTE_UID}-old`];
        for (const [i, changed] of names.entries()) {
            for (const v of names) {
                await write_note(notes_root, v, `text of ${v}\n`);
            }
            await cache_api_notes_invalidate({user_dir: app.user_dir}, NOTE_UID);
            assert.deepEqual(await read_list(), names.toReversed().map(v => [v, `text of ${v}\n`]));

            const url = `/api/v1/notes/${encodeURIComponent(changed)}`;
            const {uid, body, prefix} = await app.send_json('GET', url).then(v => v.json());
            assert.deepEqual([uid, body, prefix], [changed, `text of ${changed}\n`, `/r/${encodeURIComponent(changed)}/`]);
            assert.equal((await app.send_json('PATCH', url, {body: 'changed'})).status, 204);
            assert.deepEqual(await Promise.all(names.map(v => read_text(notes_root, v))), names.map(v => v === changed ? 'changed\n' : `text of ${v}\n`));
            assert.equal((await app.send_json('DELETE', url)).status, 200);
            assert.deepEqual((await fs.readdir(notes_root)).sort(), names.toSpliced(i, 1).sort());
        }
    });

    it('gives a note its uid again when the other one with it is gone', async function () {
        const names = ['20260717_090000-garden', '20260717_090000-house'];
        for (const v of names) {
            await write_note(notes_root, v, `${v}\n`);
        }
        assert.deepEqual((await read_list()).map(v => v[0]), [NOTE_UID, ...names.toReversed()]);
        assert.equal((await app.send_json('PATCH', '/api/v1/notes/20260717_090000', {body: 'whose?'})).ok, false);
        assert.equal((await app.send_json('DELETE', `/api/v1/notes/${names[0]}`)).status, 200);
        assert.deepEqual(await read_list(), [[NOTE_UID, 'Test note\n'], ['20260717_090000', `${names[1]}\n`]]);
    });

    async function read_list() {
        const {items} = await app.send_json('GET', '/api/v1/notes').then(v => v.json());
        return items.map(v => [v.uid, v.body]);
    }

    async function write_note(root, name, text) {
        await fs.mkdir(path.join(root, name), {recursive: true});
        await fs.writeFile(path.join(root, name, 'README.md'), text);
    }

    function read_text(root, name) {
        return fs.readFile(path.join(root, name, 'README.md'), 'utf8');
    }
});
