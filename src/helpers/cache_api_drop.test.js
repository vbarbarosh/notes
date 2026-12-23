const assert = require('assert');
const cache_api_drop = require('./cache_api_drop');
const fs = require('fs/promises');
const ignore = require('@vbarbarosh/node-helpers/src/ignore');
const os = require('os');
const path = require('path');

describe('cache_api_drop', function () {
    const {readdir, unlink} = fs;
    let root;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'cache-api-drop-'));
    });

    afterEach(async function () {
        Object.assign(fs, {readdir, unlink});
        await fs.rm(root, {force: true, recursive: true});
    });

    it('removes the copies and the drafts of one note, and no others', async function () {
        const others = ['20260101_000001.json', '20260101_000001.json.5f2c.tmp'];
        await write('20260101_000000.json', '20260101_000000-a.json.b.json', '20260101_000000.json.5f2c.tmp', ...others);
        await cache_api_drop(root, '20260101_000000');

        assert.deepEqual((await readdir(root)).sort(), others);
    });

    it('removes a draft that has just become a copy', async function () {
        await write('notes.json.5f2c.tmp');
        fs.readdir = async function (dir) {
            fs.readdir = readdir;
            const names = await readdir(dir);
            await finish_draft();
            return names;
        };
        await cache_api_drop(root, 'notes.json');

        assert.deepEqual(await readdir(root), []);
    });

    // A big folder is read in parts: a name that changes meanwhile may be in none of them.
    it('removes a draft that became a copy while the folder was being listed', async function () {
        await write('notes.json.5f2c.tmp');
        fs.readdir = async function () {
            fs.readdir = readdir;
            await finish_draft();
            return [];
        };
        await cache_api_drop(root, 'notes.json');

        assert.deepEqual(await readdir(root), []);
    });

    it('lets no draft become a copy once the copies are removed', async function () {
        await write('notes.json', 'notes.json.5f2c.tmp');
        fs.unlink = async function (file) {
            if (file.endsWith('.tmp')) {
                await new Promise(v => setTimeout(v, 20));
            }
            await unlink(file);
            if (file.endsWith('.json')) {
                await finish_draft().catch(ignore);
            }
        };
        await cache_api_drop(root, 'notes.json');

        assert.deepEqual(await readdir(root), []);
    });

    it('has nothing to do where nothing was kept yet', async function () {
        await cache_api_drop(path.join(root, 'cache'), 'notes.json');

        assert.deepEqual(await readdir(root), []);
    });

    function write(...names) {
        return Promise.all(names.map(v => fs.writeFile(path.join(root, v), '')));
    }

    function finish_draft() {
        return fs.rename(path.join(root, 'notes.json.5f2c.tmp'), path.join(root, 'notes.json'));
    }
});
