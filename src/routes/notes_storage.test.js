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

    it('stores a file with a backslash in its name, and lists it', async function () {
        const response = await app.send_file('POST', `/api/v1/notes/${NOTE_UID}/files`, 'file', 'folder\\file.txt', 'x');
        assert.equal(response.status, 200);
        assert.equal((await response.json()).path, 'folder_file.txt');
        const {items} = await (await app.send_json('GET', '/api/v1/notes')).json();
        assert.deepEqual(items[0].files.map(v => v.path), ['folder_file.txt']);
    });

    it('keeps no file of a request that it refuses', async function () {
        const files_root = path.join(notes_root, NOTE_UID, 'files');
        await fs.mkdir(path.join(files_root, 'docs'), {recursive: true});
        await fs.writeFile(path.join(files_root, 'a.txt'), 'first');
        const requests = [
            ['POST', '20260719_120000/files'],
            ['PUT', '20260719_120000/files/a.txt'],
            ['POST', `${NOTE_UID}/files?overwrite=1`],
            ['PUT', `${NOTE_UID}/files/a.txt?overwrite=0`],
            ['PUT', `${NOTE_UID}/files/a.txt/b.txt`],
            ['PUT', `${NOTE_UID}/files/docs`],
        ];
        for (const [method, url] of requests) {
            const response = await app.send_file(method, `/api/v1/notes/${url}`, 'file', 'a.txt', 'second');
            assert.equal(response.ok, false, `${method} ${url}`);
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
