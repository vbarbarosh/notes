const assert = require('assert');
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

    async function write_note(root, name, text) {
        await fs.mkdir(path.join(root, name), {recursive: true});
        await fs.writeFile(path.join(root, name, 'README.md'), text);
    }

    function read_text(root, name) {
        return fs.readFile(path.join(root, name, 'README.md'), 'utf8');
    }
});
