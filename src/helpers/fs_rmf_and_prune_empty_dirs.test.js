const assert = require('assert');
const fs = require('fs/promises');
const fs_rmf_and_prune_empty_dirs = require('./fs_rmf_and_prune_empty_dirs');
const os = require('os');
const path = require('path');

describe('fs_rmf_and_prune_empty_dirs', function () {
    let root;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-prune-'));
        await fs.mkdir(path.join(root, 'note', 'files', 'docs'), {recursive: true});
        await fs.writeFile(path.join(root, 'note', 'a.json'), '{}');
    });

    afterEach(() => fs.rm(root, {recursive: true, force: true}));

    it('removes a file, and the folders above it that have nothing else', async function () {
        await fs.writeFile(path.join(root, 'note', 'files', 'docs', 'b.json'), '{}');
        await fs_rmf_and_prune_empty_dirs(root, path.join(root, 'note', 'files', 'docs', 'b.json'));
        assert.deepEqual(await fs.readdir(root, {recursive: true}), ['note', 'note/a.json']);
    });

    it('takes a file for removed when none can be there, for its name is too long', async function () {
        await fs_rmf_and_prune_empty_dirs(root, path.join(root, 'note', 'files', 'docs', `${'b'.repeat(251)}.json`));
        assert.deepEqual(await fs.readdir(root, {recursive: true}), ['note', 'note/a.json']);
    });

    it('does not hide that something could not be removed', async function () {
        await assert.rejects(fs_rmf_and_prune_empty_dirs(root, path.join(root, 'note', 'files')));
        assert.deepEqual((await fs.readdir(root, {recursive: true})).sort(), ['note', 'note/a.json', 'note/files', 'note/files/docs']);
    });
});
