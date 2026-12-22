const assert = require('assert');
const child_process = require('child_process');
const fs = require('fs/promises');
const fs_write_atomic = require('./fs_write_atomic');
const os = require('os');
const path = require('path');
const {promisify} = require('util');

const exec_file = promisify(child_process.execFile);

describe('fs_write_atomic', function () {
    let root;
    let file;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-write-atomic-'));
        file = path.join(root, 'README.md');
    });

    afterEach(async function () {
        await fs.rm(root, {force: true, recursive: true});
    });

    it('creates and replaces a file and leaves nothing beside it', async function () {
        await fs_write_atomic(file, 'first');
        await fs_write_atomic(file, 'second');

        assert.equal(await fs.readFile(file, 'utf8'), 'second');
        assert.deepEqual(await fs.readdir(root), ['README.md']);
    });

    it('never shows a part of the content', async function () {
        const texts = ['a'.repeat(300000), 'b'.repeat(500000)];
        await fs_write_atomic(file, texts[0]);

        let writing = true;
        const writes = write_all().finally(function () {
            writing = false;
        });
        while (writing) {
            assert.ok(texts.includes(await fs.readFile(file, 'utf8')));
        }
        await writes;

        async function write_all() {
            for (let i = 0; i < 20; ++i) {
                await fs_write_atomic(file, texts[i % 2]);
            }
        }
    });

    it('keeps the old content when the disk is full', async function () {
        await fs.writeFile(file, 'the old text');

        // `ulimit -f` fails a write past 8 KB the way a full disk does. The
        // report of c8 would not fit either.
        const script = `
            process.on('SIGXFSZ', function () {});
            require(${JSON.stringify(require.resolve('./fs_write_atomic'))})(${JSON.stringify(file)}, 'x'.repeat(100000)).catch(e => console.log(e.code));
        `;
        const {stdout} = await exec_file('sh', ['-c', 'unset NODE_V8_COVERAGE; ulimit -f 8; exec "$0" -e "$1"', process.execPath, script]);

        assert.equal(stdout.trim(), 'EFBIG');
        assert.equal(await fs.readFile(file, 'utf8'), 'the old text');
        assert.deepEqual(await fs.readdir(root), ['README.md']);
    });

    it('keeps a private file private, also while it is written', async function () {
        await fs.writeFile(file, 'the old text');
        await fs.chmod(file, 0o600);

        const modes = [];
        await fs_write_atomic(file, parts());

        assert.deepEqual(modes, [0o600]);
        assert.equal(await mode_of(file), 0o600);
        assert.equal(await fs.readFile(file, 'utf8'), 'one, two');

        async function* parts() {
            yield 'one, ';
            const temp_name = (await fs.readdir(root)).find(v => v.endsWith('.tmp'));
            modes.push(await mode_of(path.join(root, temp_name)));
            yield 'two';
        }
    });

    it('gives a new file the mode asked for', async function () {
        await fs_write_atomic(file, 'text', {mode: 0o600});

        assert.equal(await mode_of(file), 0o600);
    });

    it('writes to where a symbolic link points', async function () {
        const link = path.join(root, 'link.md');
        await fs.writeFile(file, 'the old text');
        await fs.symlink(file, link);
        await fs_write_atomic(link, 'the new text');

        assert.equal(await fs.readFile(file, 'utf8'), 'the new text');
        assert.ok((await fs.lstat(link)).isSymbolicLink());
    });

    async function mode_of(name) {
        return (await fs.stat(name)).mode & 0o777;
    }
});
