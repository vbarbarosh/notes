const assert = require('assert');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const remove_old_uploads = require('./remove_old_uploads');

const HOUR = 3600*1000;

describe('remove_old_uploads', function () {
    const {log, error} = console;
    let root;
    let lines;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-old-uploads-'));
        lines = [];
        console.log = keep_line;
        console.error = keep_line;
    });

    afterEach(async function () {
        Object.assign(console, {log, error});
        await fs.rm(root, {force: true, recursive: true});
    });

    it('removes of every user what nobody touched for a day', async function () {
        const linked = path.join(root, 'elsewhere', 'chunks');
        const dirs = [path.join(root, 'chunks'), path.join(root, 'temp-uploads'), path.join(root, 'users', 'anna', 'chunks'), linked];
        for (const dir of dirs) {
            await write(path.join(dir, 'old', 'chunk_0'), 25);
            await write(path.join(dir, 'old.assembling', 'chunk_0'), 25);
            await write(path.join(dir, 'young', 'chunk_0'), 23);
            await write(path.join(dir, 'old-file'), 25);
        }
        await write(path.join(root, 'users', 'stray.txt'), 25);
        await fs.symlink(path.dirname(linked), path.join(root, 'users', 'linked'));
        await remove_old_uploads(root);

        assert.deepEqual(await Promise.all(dirs.map(v => fs.readdir(v))), dirs.map(() => ['young']));
        assert.equal(lines.length, 12);
        assert.match(lines[0], /^\[old_upload_removed\] .+\/chunks\/old mtime=\d{4}-\d\d-\d\dT[\d:.]+Z$/);
        assert.deepEqual((await fs.readdir(path.join(root, 'users'))).sort(), ['anna', 'linked', 'stray.txt']);
    });

    it('leaves alone what belongs to a note, and what a link leads to', async function () {
        const letter = path.join(root, 'letters', 'letter.txt');
        const kept = [path.join(root, 'notes', '20260718_120000', 'files', 'chunks', 'a.txt'), path.join(root, 'trash-bin', 'chunks', 'a.txt'), letter];
        for (const v of kept) {
            await write(v, 100);
        }
        await fs.mkdir(path.join(root, 'temp-uploads'));
        const link = path.join(root, 'temp-uploads', 'link');
        await fs.symlink(path.dirname(letter), link);
        await fs.lutimes(link, new Date(Date.now() - 25*HOUR), new Date(Date.now() - 25*HOUR));
        await remove_old_uploads(root);

        assert.deepEqual(await fs.readdir(path.dirname(link)), []);
        assert.deepEqual(await Promise.all(kept.map(v => fs.readFile(v, 'utf8'))), kept.map(() => 'x'));
    });

    it('goes on after one that it can not remove', async function () {
        const dir = path.join(root, 'chunks');
        for (const v of ['a', 'b', 'c']) {
            await write(path.join(dir, v, 'chunk_0'), 25);
        }
        await fs.chmod(path.join(dir, 'b'), 0o555);
        await remove_old_uploads(root);
        await fs.chmod(path.join(dir, 'b'), 0o755);

        assert.deepEqual(await fs.readdir(dir), ['b']);
        assert.match(lines[1], /^\[old_upload_error\] EACCES/);
        await remove_old_uploads(path.join(root, 'nowhere'));
        assert.equal(lines.length, 3);
    });

    function keep_line(line) {
        lines.push(line);
    }

    async function write(file, age_in_hours) {
        const time = new Date(Date.now() - age_in_hours*HOUR);
        await fs.mkdir(path.dirname(file), {recursive: true});
        await fs.writeFile(file, 'x');
        await fs.utimes(file, time, time);
        await fs.utimes(path.dirname(file), time, time);
    }
});
