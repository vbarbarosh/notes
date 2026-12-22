const assert = require('assert');
const fs = require('fs/promises');
const path = require('path');
const test_server = require('../helpers/test_server');

const NOTE_UID = '20260718_120000';

describe('chunked upload routes', function () {
    let app;
    let note_dir;

    beforeEach(async function () {
        app = await test_server(require('./files'));
        note_dir = path.join(app.user_dir, 'notes', NOTE_UID);
        await fs.mkdir(note_dir, {recursive: true});
        await fs.writeFile(path.join(note_dir, 'README.md'), 'Test note\n');
    });

    afterEach(() => app.close());

    it('puts the chunks together in their order', async function () {
        const upload_id = await start('docs/film.txt', 3);
        for (const i of [2, 0, 1]) {
            assert.equal((await send_chunk(upload_id, i, `part ${i};`)).status, 200);
        }
        const response = await assemble(upload_id, NOTE_UID);

        assert.equal(response.status, 200);
        assert.equal((await response.json()).path, 'docs/film.txt');
        assert.equal(await fs.readFile(path.join(note_dir, 'files', 'docs', 'film.txt'), 'utf8'), 'part 0;part 1;part 2;');
        assert.deepEqual(await fs.readdir(path.join(app.user_dir, 'chunks')), []);
        assert.deepEqual(await fs.readdir(path.join(app.user_dir, 'temp-uploads')), []);
    });

    it('stores into the notes of the user only', async function () {
        const outside = path.join(app.user_dir, 'outside');
        await fs.mkdir(outside);
        const upload_id = await start('a.txt', 1);
        await send_chunk(upload_id, 0, 'content');

        for (const note_uid of ['../outside', outside, '..', '.', ['../outside'], {}]) {
            assert.equal((await assemble(upload_id, note_uid)).status, 404, String(note_uid));
        }
        assert.deepEqual(await fs.readdir(outside), []);
        assert.deepEqual(await fs.readdir(path.join(app.user_dir, 'temp-uploads')), []);
        assert.equal((await assemble(upload_id, NOTE_UID)).status, 200); // the chunks are still there
    });

    it('answers when the file can not be written, and the chunks are kept', async function () {
        const upload_id = await start('a.txt', 1);
        await send_chunk(upload_id, 0, 'content');
        const obstacle = path.join(app.user_dir, 'temp-uploads', `${upload_id}_assembled`);
        await fs.mkdir(obstacle);

        assert.equal((await assemble(upload_id, NOTE_UID)).status, 500);
        await fs.rmdir(obstacle);
        assert.equal((await assemble(upload_id, NOTE_UID)).status, 200);
    });

    it('takes only the upload ids it gives', async function () {
        const meta = {filename: 'x', total_chunks: 0, user_uid: null};
        await fs.writeFile(path.join(note_dir, 'meta.json'), JSON.stringify(meta));
        await start('a.txt', 1);
        const upload_id = encodeURIComponent(`../notes/${NOTE_UID}`);

        assert.equal((await assemble(upload_id, NOTE_UID)).status, 404);
        assert.equal((await send_chunk(upload_id, 0, 'x')).status, 404);
        assert.deepEqual((await fs.readdir(note_dir)).sort(), ['README.md', 'meta.json']);
        assert.deepEqual(await fs.readdir(path.join(app.user_dir, 'temp-uploads')), []);
    });

    async function start(filename, total_chunks) {
        const response = await app.send_json('POST', '/api/v1/files/upload/start', {filename, total_chunks});
        assert.equal(response.status, 200);
        return (await response.json()).upload_id;
    }

    function send_chunk(upload_id, chunk_index, contents) {
        return app.send_file('POST', `/api/v1/files/upload/${upload_id}/chunk/${chunk_index}`, 'chunk', 'chunk', contents);
    }

    function assemble(upload_id, note_uid) {
        return app.send_json('POST', `/api/v1/files/upload/${upload_id}/assemble`, {note_uid});
    }
});
