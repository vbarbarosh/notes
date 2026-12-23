const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const assert = require('assert');
const fs = require('fs/promises');
const fs_write_over_file = require('./fs_write_over_file');
const os = require('os');
const path = require('path');

describe('fs_write_over_file', function () {
    let root;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-overwrite-file-'));
    });

    afterEach(async function () {
        await fs.rm(root, {force: true, recursive: true});
    });

    it('overwrites files under apps/', async function () {
        const first = await fs_write_over_file(root, file('apps/demo/index.js', 'first'));
        const second = await fs_write_over_file(root, file('apps/demo/index.js', 'second'));

        assert.equal(first, second);
        assert.equal(path.relative(root, second), 'apps/demo/index.js');
        assert.equal(await fs.readFile(second, 'utf8'), 'second');
    });

    it('refuses a file that is not under apps/, and says so', async function () {
        for (const v of [file('image.png', 'image'), {originalname: 'image.png', path: path.join(root, 'temp')}]) {
            const error = await fs_write_over_file(root, v).catch(e => e);
            assert.equal(error instanceof UserFriendlyError, true);
            assert.equal(error.message, 'overwrite=1 is only allowed for files under apps/');
        }
    });
});

function file(originalname, contents)
{
    return {originalname, buffer: Buffer.from(contents)};
}
