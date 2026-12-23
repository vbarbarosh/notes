const assert = require('assert');
const fs = require('fs/promises');
const path = require('path');
const test_server = require('./test_server');

const NOTE_UID = '20260718_120000';
const NOTE_URL = `/api/v1/notes/${NOTE_UID}`;

describe('cache_api_notes', function () {
    const {readFile, readdir} = fs;
    let app;
    let gate;

    beforeEach(async function () {
        gate = Promise.withResolvers();
        app = await test_server(require('../routes/notes'));
        const dir = path.join(app.user_dir, 'notes', NOTE_UID);
        await fs.mkdir(path.join(dir, 'files'), {recursive: true});
        await fs.writeFile(path.join(dir, 'README.md'), 'old\n');
        await fs.writeFile(path.join(dir, 'files', 'a.txt'), 'a');
    });

    afterEach(function () {
        Object.assign(fs, {readFile, readdir});
        gate.resolve();
        return app.close();
    });

    const changes = [
        {name: 'a save', change: v => v.send_json('PATCH', NOTE_URL, {body: 'new'}), notes: ['new a.txt']},
        {name: 'an upload', change: v => v.send_file('POST', `${NOTE_URL}/files`, 'file', 'b.txt', 'b'), notes: ['old a.txt b.txt']},
        {name: 'a rename', change: v => v.send_json('PATCH', `${NOTE_URL}/files/a.txt`, {path: 'c.txt'}), notes: ['old c.txt']},
        {name: 'the delete of a file', change: v => v.send_json('DELETE', `${NOTE_URL}/files/a.txt`), notes: ['old']},
        {name: 'the delete of a note', change: v => v.send_json('DELETE', NOTE_URL), notes: []},
        {name: 'the making of a note', change: v => v.send_json('POST', '/api/v1/notes', {body: 'made'}), notes: ['made', 'old a.txt']},
    ];
    for (const {name, change, notes} of changes) {
        it(`does not keep what was read before the end of ${name}`, async function () {
            const begun = hold_readings(2);
            const old_answers = [app.send_json('GET', '/api/v1/notes'), app.send_json('GET', NOTE_URL)];
            await begun;
            assert.equal((await change(app)).ok, true);
            gate.resolve();
            await Promise.all(old_answers);

            assert.deepEqual(await read_list(), notes);
            const response = await app.send_json('GET', NOTE_URL);
            assert.equal(response.ok ? show_note(await response.json()) : undefined, notes.at(-1));
            const names = await readdir(path.join(app.user_dir, 'cache'), {recursive: true});
            assert.deepEqual(names.filter(v => v.endsWith('.tmp')), []);
        });
    }

    it('drops the copy of a note before the list that is made of it', async function () {
        assert.deepEqual(await read_list(), ['old a.txt']);
        let count = 0;
        // Somebody reads the list at every step of the drop.
        fs.readdir = async function (dir, ...args) {
            if (dir.includes('/cache/')) {
                count++;
                await read_list();
            }
            return readdir(dir, ...args);
        };
        await app.send_json('PATCH', NOTE_URL, {body: 'new'});

        assert.notEqual(count, 0);
        assert.deepEqual(await read_list(), ['new a.txt']);
    });

    // The next readings of a text get what is there now, and give it when the gate opens. Resolves when all have begun.
    function hold_readings(expected) {
        const {promise, resolve} = Promise.withResolvers();
        let count = 0;
        fs.readFile = async function (file, ...args) {
            const out = await readFile(file, ...args);
            if (path.basename(file) === 'README.md' && (count < expected)) {
                if (++count === expected) {
                    resolve();
                }
                await gate.promise;
            }
            return out;
        };
        return promise;
    }

    async function read_list() {
        const {items} = await (await app.send_json('GET', '/api/v1/notes')).json();
        return items.map(show_note);
    }

    function show_note(note) {
        return [note.body.trim(), ...note.files.map(v => v.path)].join(' ');
    }
});
