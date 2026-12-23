const assert = require('assert');
const fs = require('fs/promises');
const node_fs = require('fs');
const path = require('path');
const test_server = require('../helpers/test_server');
const {Readable} = require('stream');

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
        assert.deepEqual(await read_uploads(), []);
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    it('keeps a dot in front of a name', async function () {
        const upload_id = await start('.config/.env', 1);
        await send_chunk(upload_id, 0, 'content');
        assert.equal((await (await assemble(upload_id, NOTE_UID)).json()).path, '.config/.env');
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
        assert.equal((await assemble(upload_id, NOTE_UID)).status, 200); // the chunks are still there
    });

    it('answers when the file can not be stored, and leaves nothing of it', async function () {
        const upload_id = await start('a.txt', 2);
        await send_chunk(upload_id, 0, 'one');
        await send_chunk(upload_id, 1, 'two');
        await fs.writeFile(path.join(note_dir, 'files'), 'no folder');

        const response = await assemble(upload_id, NOTE_UID);
        assert.deepEqual([response.status, await response.json()], [409, {error: 'One of the folders in the path is a file'}]);
        assert.deepEqual(await read_uploads(), []);
        assert.equal((await assemble(upload_id, NOTE_UID)).status, 404);
    });

    it('takes a name, a whole number of chunks, and the numbers below it', async function () {
        const counts = [undefined, null, '', 'many', '1.5', 1.5, 0, -1, 1e300, {}].map(v => ({filename: 'a.txt', total_chunks: v}));
        const names = [undefined, '', 5, {}, ['a.txt']].map(v => ({filename: v, total_chunks: 1}));
        for (const body of [...counts, ...names]) {
            const response = await app.send_json('POST', '/api/v1/files/upload/start', body);
            assert.deepEqual([response.status, await response.json()], [400, {error: 'filename, and total_chunks as a whole number, are required'}]);
        }
        const upload_id = await start('a.txt', '2');
        for (const chunk_index of ['abc', 'NaN', '1.5', '1e0', '0x1', '-1', '2']) {
            const response = await send_chunk(upload_id, chunk_index, 'x');
            assert.deepEqual([response.status, await response.json()], [400, {error: 'Invalid chunk index'}]);
        }
        assert.deepEqual(await read_uploads(), [upload_id]);
        assert.deepEqual(await fs.readdir(path.join(app.user_dir, 'chunks', upload_id)), ['meta.json']);
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    it('drops an upload with its chunks', async function () {
        const upload_id = await start('a.txt', 2);
        const others_id = await start('b.txt', 1);
        await fs.writeFile(path.join(app.user_dir, 'chunks', others_id, 'meta.json'), JSON.stringify({user_uid: 'other', total_chunks: 1}));
        await send_chunk(upload_id, 0, 'one');

        assert.equal((await drop(upload_id)).status, 200);
        assert.equal((await drop(others_id)).status, 404);
        assert.deepEqual(await read_uploads(), [others_id]);
        assert.equal((await drop(upload_id)).status, 404);
        assert.equal((await send_chunk(upload_id, 1, 'two')).status, 404);
        assert.equal((await assemble(upload_id, NOTE_UID)).status, 404);
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    it('makes one file of an upload, and lets nobody touch its chunks meanwhile', async function () {
        const {upload_id, answer, release} = await start_slow_assembling();
        assert.equal((await assemble(upload_id, NOTE_UID)).status, 404);
        assert.equal((await send_chunk(upload_id, 1, 'other')).status, 404);
        assert.equal((await drop(upload_id)).status, 404);
        release();

        assert.equal((await answer).status, 200);
        assert.deepEqual(await fs.readdir(path.join(note_dir, 'files')), ['film.txt']);
        assert.equal(await fs.readFile(path.join(note_dir, 'files', 'film.txt'), 'utf8'), 'part 0;part 1;part 2;');
        assert.deepEqual(await read_uploads(), []);
    });

    it('does not bring back a note that is deleted while the chunks are put together', async function () {
        const {answer, release} = await start_slow_assembling();
        await fs.rm(note_dir, {recursive: true});
        release();

        assert.equal((await answer).status, 404);
        assert.deepEqual(await fs.readdir(path.dirname(note_dir)), []);
        assert.deepEqual(await read_uploads(), []);
    });

    it('takes only the upload ids it gives', async function () {
        const meta = {filename: 'x', total_chunks: 0, user_uid: null};
        await fs.writeFile(path.join(note_dir, 'meta.json'), JSON.stringify(meta));
        await start('a.txt', 1);
        const upload_id = encodeURIComponent(`../notes/${NOTE_UID}`);

        assert.equal((await assemble(upload_id, NOTE_UID)).status, 404);
        assert.equal((await send_chunk(upload_id, 0, 'x')).status, 404);
        assert.equal((await drop(upload_id)).status, 404);
        assert.deepEqual((await fs.readdir(note_dir)).sort(), ['README.md', 'meta.json']);
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    // The server gets nothing of the second chunk before `release`.
    async function start_slow_assembling() {
        const upload_id = await start('film.txt', 3);
        for (const i of [0, 1, 2]) {
            await send_chunk(upload_id, i, `part ${i};`);
        }
        const begun = Promise.withResolvers();
        const released = Promise.withResolvers();
        const {createReadStream} = node_fs;
        node_fs.createReadStream = function (file) {
            node_fs.createReadStream = createReadStream;
            return Readable.from(read_late(file));
        };
        const answer = assemble(upload_id, NOTE_UID);
        await begun.promise;
        return {upload_id, answer, release: released.resolve};

        async function* read_late(file) {
            begun.resolve();
            await released.promise;
            yield* createReadStream(file);
        }
    }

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

    function drop(upload_id) {
        return app.send_json('DELETE', `/api/v1/files/upload/${upload_id}`);
    }

    function read_uploads() {
        return fs.readdir(path.join(app.user_dir, 'chunks'));
    }
});
