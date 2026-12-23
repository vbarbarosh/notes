const assert = require('assert');
const fs = require('fs/promises');
const fs_write_unique_file = require('./fs_write_unique_file');
const os = require('os');
const path = require('path');

describe('fs_write_unique_file', function () {
    let root;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-unique-file-'));
    });

    afterEach(async function () {
        await fs.rm(root, {force: true, recursive: true});
    });

    it('adds a numeric suffix when a file already exists', async function () {
        const first = await fs_write_unique_file(root, file('image.png', 'first'));
        const second = await fs_write_unique_file(root, file('image.png', 'second'));

        assert.equal(path.basename(first), 'image.png');
        assert.equal(path.basename(second), 'image_2.png');
        assert.equal(await fs.readFile(first, 'utf8'), 'first');
        assert.equal(await fs.readFile(second, 'utf8'), 'second');
    });

    it('uses parenthesized numbers when the name has spaces', async function () {
        await fs_write_unique_file(root, file('my image.png', 'first'));
        const second = await fs_write_unique_file(root, file('my image.png', 'second'));

        assert.equal(path.basename(second), 'my image (2).png');
    });

    it('uses the first underscore or hyphen from the name', async function () {
        await fs_write_unique_file(root, file('my_image.png', 'first'));
        await fs_write_unique_file(root, file('my-image.png', 'first'));
        await fs_write_unique_file(root, file('my-image_v1.png', 'first'));

        const underscore = await fs_write_unique_file(root, file('my_image.png', 'second'));
        const hyphen = await fs_write_unique_file(root, file('my-image.png', 'second'));
        const first_separator = await fs_write_unique_file(root, file('my-image_v1.png', 'second'));

        assert.equal(path.basename(underscore), 'my_image_2.png');
        assert.equal(path.basename(hyphen), 'my-image-2.png');
        assert.equal(path.basename(first_separator), 'my-image_v1-2.png');
    });

    it('keeps a dot in front of a name, also in the name of the second file', async function () {
        for (const name of ['.env', '.env.local', '.config/a.json']) {
            await fs_write_unique_file(root, file(name, 'first'));
            await fs_write_unique_file(root, file(name, 'second'));
        }

        assert.deepEqual((await fs.readdir(root)).sort(), ['.config', '.env', '.env.local', '.env_2', '.env_2.local']);
        assert.deepEqual((await fs.readdir(path.join(root, '.config'))).sort(), ['a.json', 'a_2.json']);
    });

    it('keeps colliding uploads in the same sanitized directory', async function () {
        const first = await fs_write_unique_file(root, file('../nested/image.png', 'first'));
        const second = await fs_write_unique_file(root, file('../nested/image.png', 'second'));

        assert.equal(path.relative(root, first), 'nested/image.png');
        assert.equal(path.relative(root, second), 'nested/image_2.png');
    });

    it('gives a name that leads nowhere a place in the folder', async function () {
        const files_root = path.join(root, 'files');
        for (const name of ['..', '.', '/', '../..', '\0']) {
            await fs_write_unique_file(files_root, file(name, 'x'));
        }

        assert.deepEqual(await fs.readdir(root), ['files']);
        assert.deepEqual((await fs.readdir(files_root)).sort(), ['file', 'file_2', 'file_3', 'file_4', 'file_5']);
    });

    it('handles parallel writes with the same requested name', async function () {
        const files = await Promise.all([
            fs_write_unique_file(root, file('image.png', 'one')),
            fs_write_unique_file(root, file('image.png', 'two')),
            fs_write_unique_file(root, file('image.png', 'three')),
        ]);

        assert.deepEqual(files.map(v => path.basename(v)).sort(), [
            'image.png',
            'image_2.png',
            'image_3.png',
        ]);
    });

    it('keeps every one of many parallel uploads of one name', async function () {
        const texts = Array.from({length: 24}, (_, i) => `upload ${i}`);
        const files = await Promise.all(texts.map(async function (text, i) {
            const uploaded_file = path.join(root, `upload-${i}`);
            await fs.writeFile(uploaded_file, text);
            return fs_write_unique_file(path.join(root, 'files'), {originalname: 'image.png', path: uploaded_file});
        }));

        const stored = await Promise.all(files.map(v => fs.readFile(v, 'utf8')));
        assert.deepEqual(stored, texts);
        assert.deepEqual(await fs.readdir(root), ['files']);
    });
});

function file(originalname, contents)
{
    return {originalname, buffer: Buffer.from(contents)};
}
