const assert = require('assert');
const cache_api = require('./cache_api');
const cache_api_drop = require('./cache_api_drop');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

describe('cache_api', function () {
    const log_error = console.error;
    const {writeFile} = fs;
    let root;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'cache-api-'));
    });

    afterEach(async function () {
        console.error = log_error;
        fs.writeFile = writeFile;
        await fs.rm(root, {force: true, recursive: true});
    });

    it('creates missing cache files', async function () {
        const file = path.join(root, 'cache', 'api', 'notes.json');
        const result = await cache_api(file, async () => ({items: [{uid: 'a'}]}));

        assert.deepEqual(result, {items: [{uid: 'a'}]});
        assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), result);
    });

    it('returns cached data without rebuilding', async function () {
        const file = path.join(root, 'cache', 'api', 'notes.json');
        await fs.mkdir(path.dirname(file), {recursive: true});
        await fs.writeFile(file, JSON.stringify({items: [{uid: 'cached'}]}));

        const result = await cache_api(file, async function () {
            throw new Error('should not rebuild');
        });

        assert.deepEqual(result, {items: [{uid: 'cached'}]});
    });

    it('recreates broken json cache files', async function () {
        const file = path.join(root, 'cache', 'api', 'notes.json');
        await fs.mkdir(path.dirname(file), {recursive: true});
        await fs.writeFile(file, '{');

        const result = await cache_api(file, async () => ({items: []}));

        assert.deepEqual(result, {items: []});
        assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), result);
    });

    it('answers even when the copy can not be kept', async function () {
        await fs.symlink('/nowhere/cache', path.join(root, 'cache'));
        const result = await cache_api(path.join(root, 'cache', 'notes.json'), async () => ({items: []}));

        assert.deepEqual(result, {items: []});
    });

    it('leaves no part of a copy when the disk is full', async function () {
        fs.writeFile = async function (file, data, options) {
            await writeFile(file, data.slice(0, 5), options);
            if (data) {
                throw Object.assign(new Error('ENOSPC: no space left on device'), {code: 'ENOSPC'});
            }
        };
        const result = await cache_api(path.join(root, 'notes.json'), async () => ({items: []}));

        assert.deepEqual(result, {items: []});
        assert.deepEqual(await fs.readdir(root), []);
    });

    it('gives what was read during a change, and does not keep it', async function () {
        const messages = [];
        console.error = function (message) {
            messages.push(message);
        };
        const result = await cache_api(path.join(root, 'notes.json'), async function () {
            await cache_api_drop(root, 'notes.json');
            return 'old';
        });

        assert.equal(result, 'old');
        assert.deepEqual(await fs.readdir(root), []);
        assert.deepEqual(messages, []);
    });

    it('does not keep a copy that was dropped while it was written', async function () {
        fs.writeFile = async function (file, data, options) {
            await writeFile(file, data, options);
            if (data && file.endsWith('.tmp')) {
                await cache_api_drop(root, 'notes.json');
            }
        };
        const result = await cache_api(path.join(root, 'notes.json'), async () => 'old');

        assert.equal(result, 'old');
        assert.deepEqual(await fs.readdir(root), []);
    });

    it('keeps what was read after a change, though an older reading ends last', async function () {
        const file = path.join(root, 'notes.json');
        const begun = Promise.withResolvers();
        const gate = Promise.withResolvers();
        const old = cache_api(file, async function () {
            begun.resolve();
            return gate.promise;
        });
        await begun.promise;
        await cache_api_drop(root, 'notes.json');
        await cache_api(file, async () => 'new');
        gate.resolve('old');

        assert.equal(await old, 'old');
        assert.equal(await cache_api(file, async () => 'not needed'), 'new');
        assert.deepEqual(await fs.readdir(root), ['notes.json']);
    });

    it('answers when the name leaves no room for a copy', async function () {
        const messages = [];
        console.error = function (message) {
            messages.push(message);
        };
        for (const length of [210, 250, 255]) {
            const file = path.join(root, `${'n'.repeat(length)}.json`);

            assert.equal(await cache_api(file, async () => length), length);
        }

        assert.deepEqual(await fs.readdir(root), []);
        assert.deepEqual(messages, []);
    });

    it('leaves nothing behind when an answer can not be built', async function () {
        const answer = cache_api(path.join(root, 'notes.json'), async function () {
            throw new Error('Not Found');
        });

        await assert.rejects(answer, {message: 'Not Found'});
        assert.deepEqual(await fs.readdir(root), []);
    });
});
