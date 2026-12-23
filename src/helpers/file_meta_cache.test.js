const assert = require('assert');
const crypto = require('crypto');
const file_meta_cache = require('./file_meta_cache');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const zlib = require('zlib');

describe('file_meta_cache', function () {
    let root;
    let notes_root;
    let notes_meta_root;
    let notes_thumbnails_root;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-file-meta-'));
        notes_root = path.join(root, 'notes');
        notes_meta_root = path.join(root, 'notes.meta');
        notes_thumbnails_root = path.join(root, 'thumbnails');
        await fs.mkdir(path.join(notes_root, '20260509_121542', 'files'), {recursive: true});
    });

    afterEach(async function () {
        await fs.rm(root, {force: true, recursive: true});
    });

    it('creates and returns sha256 metadata', async function () {
        const file = path.join(notes_root, '20260509_121542', 'files', 'a.txt');
        await fs.writeFile(file, 'abc');

        const meta = await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/a.txt',
        });

        assert.equal(meta.sha256, sha256('abc'));
        assert.equal(meta.source.size, 3);
        assert.deepEqual(
            JSON.parse(await fs.readFile(path.join(notes_meta_root, '20260509_121542', 'files', 'a.txt.json'), 'utf8')),
            meta
        );
    });

    it('recreates stale metadata', async function () {
        const file = path.join(notes_root, '20260509_121542', 'files', 'a.txt');
        await fs.writeFile(file, 'abc');
        await fs.utimes(file, new Date(1000), new Date(1000));

        await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/a.txt',
        });

        await fs.writeFile(file, 'xyz');
        await fs.utimes(file, new Date(2000), new Date(2000));

        const meta = await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/a.txt',
        });

        assert.equal(meta.sha256, sha256('xyz'));
    });

    it('reuses fresh cached metadata', async function () {
        const file = path.join(notes_root, '20260509_121542', 'files', 'a.txt');
        await fs.writeFile(file, 'abc');

        await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/a.txt',
        });

        const meta_file = path.join(notes_meta_root, '20260509_121542', 'files', 'a.txt.json');
        const cached = JSON.parse(await fs.readFile(meta_file, 'utf8'));
        cached.cached_marker = true;
        await fs.writeFile(meta_file, JSON.stringify(cached));

        const meta = await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/a.txt',
        });

        assert.equal(meta.cached_marker, true);
    });

    it('takes for a picture what every browser shows, however large, and no other file', async function () {
        const files = {
            'a.avif': await picture(300, 200).avif().toBuffer(),
            'a.gif': await picture(300, 200).gif().toBuffer(),
            'a.jpg': await picture(300, 200).jpeg().toBuffer(),
            'a.png': await picture(300, 200).png().toBuffer(),
            'a.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>',
            'a.webp': await picture(300, 200).webp().toBuffer(),
            'moving.png': moving(await picture(300, 200).png().toBuffer()),
            'no-ending': await picture(300, 200).webp().toBuffer(),
        };
        for (const [name, contents] of Object.entries(files)) {
            const {type, image} = await read_meta(name, contents);
            assert.deepEqual([type, image.width, image.height], ['image', 300, 200], name);
        }
        const large = await read_meta('large.png', with_png_size(files['a.png'], 60000, 50000));
        assert.deepEqual([large.type, large.image.width, large.image.height], ['image', 60000, 50000]);
        for (const [name, contents] of [['a.tiff', await picture(300, 200).tiff().toBuffer()], ['a.bmp', 'BM is how this text begins'], ['a.txt', 'abc']]) {
            assert.equal('type' in await read_meta(name, contents), false, name);
        }
    });

    it('takes a picture that is cut short for one, unless its head is cut', async function () {
        const gif = await picture(300, 200).gif().toBuffer();
        const {type, image} = await read_meta('cut.gif', gif.subarray(0, gif.length/2));
        assert.deepEqual([type, image.width, image.height], ['image', 300, 200]);

        const damaged = (await picture(300, 200).png().toBuffer()).subarray(0, 40);
        for (let i = 0; i < 2; ++i) {
            const meta = await read_meta('damaged.png', damaged);
            assert.deepEqual([meta.mime, meta.sha256, meta.type], ['image/png', sha256(damaged), undefined]);
        }
    });

    it('keeps what an earlier version wrote down, and reads what that had nothing to say of', async function () {
        const hash = 'a'.repeat(64);
        await write_earlier('film.mp4', 'no film', {sha256: hash, mime: 'video/mp4', type: 'video', video: {streams: []}});
        await write_earlier('a.webp', await picture(300, 200).webp().toBuffer(), {sha256: hash, mime: 'image/webp'});

        const film = await read_meta('film.mp4');
        assert.deepEqual([film.cache_version, film.type, film.video], [3, 'video', {streams: []}]);
        const {cache_version, sha256: kept_hash, type} = await read_meta('a.webp');
        assert.deepEqual([cache_version, kept_hash, type], [4, hash, 'image']);
    });

    it('removes empty cache directories up to notes.meta', async function () {
        const file = path.join(notes_root, '20260509_121542', 'files', 'nested', 'a.txt');
        await fs.mkdir(path.dirname(file), {recursive: true});
        await fs.writeFile(file, 'abc');

        await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/nested/a.txt',
        });

        await file_meta_cache.remove_file_meta_cache(notes_meta_root, '20260509_121542/files/nested/a.txt');

        assert.equal(await exists(path.join(notes_meta_root, '20260509_121542')), false);
        assert.equal(await exists(notes_meta_root), true);
    });

    it('keeps non-empty cache directories while pruning', async function () {
        const file_a = path.join(notes_root, '20260509_121542', 'files', 'nested', 'a.txt');
        const file_b = path.join(notes_root, '20260509_121542', 'files', 'b.txt');
        await fs.mkdir(path.dirname(file_a), {recursive: true});
        await fs.writeFile(file_a, 'abc');
        await fs.writeFile(file_b, 'xyz');

        await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/nested/a.txt',
        });
        await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/b.txt',
        });

        await file_meta_cache.remove_file_meta_cache(notes_meta_root, '20260509_121542/files/nested/a.txt');

        assert.equal(await exists(path.join(notes_meta_root, '20260509_121542', 'files', 'nested')), false);
        assert.equal(await exists(path.join(notes_meta_root, '20260509_121542', 'files')), true);
        assert.equal(await exists(path.join(notes_meta_root, '20260509_121542', 'files', 'b.txt.json')), true);
    });

    it('removes thumbnails for a removed cache entry', async function () {
        const relative = '20260509_121542/files/nested/a.txt';
        const file = path.join(notes_root, relative);
        const thumb_512 = path.join(notes_thumbnails_root, '512', 'notes', relative);
        const thumb_1024 = path.join(notes_thumbnails_root, 'v3', '1024', 'notes', relative);
        const thumb_v4 = path.join(notes_thumbnails_root, 'v4', '1024', 'notes', relative, `${sha256('abc')}.png`);
        const thumb_of_another = path.join(notes_thumbnails_root, 'v4', '1024', 'notes', `${relative}.png`, `${sha256('abc')}.png`);
        const marker = path.join(notes_thumbnails_root, '.gitkeep');
        await fs.mkdir(path.dirname(file), {recursive: true});
        await fs.mkdir(path.dirname(thumb_v4), {recursive: true});
        await fs.mkdir(path.dirname(thumb_of_another), {recursive: true});
        await fs.writeFile(thumb_v4, 'thumbnail');
        await fs.writeFile(thumb_of_another, 'thumbnail');
        await fs.mkdir(path.dirname(thumb_512), {recursive: true});
        await fs.mkdir(path.dirname(thumb_1024), {recursive: true});
        await fs.writeFile(file, 'abc');
        await fs.writeFile(thumb_512, 'old 512 thumbnail');
        await fs.writeFile(thumb_1024, 'old 1024 thumbnail');
        await fs.writeFile(marker, '');

        await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative,
        });

        await file_meta_cache.remove_file_meta_cache(notes_meta_root, relative, notes_thumbnails_root);

        assert.equal(await exists(thumb_512), false);
        assert.equal(await exists(thumb_1024), false);
        assert.equal(await exists(path.dirname(thumb_v4)), false);
        assert.equal(await exists(thumb_of_another), true);
        assert.equal(await exists(marker), true);

        await file_meta_cache.remove_file_meta_cache(notes_meta_root, `${relative}.png`, notes_thumbnails_root);
        assert.equal(await exists(path.join(notes_thumbnails_root, 'v4', '1024', 'notes')), false);
    });

    it('removes what comes while it removes', async function () {
        const uid = '20260509_121542';
        const dirs = [path.join(notes_meta_root, uid), path.join(notes_thumbnails_root, 'v4', '1024', 'notes', uid)];
        for (let i = 0; i < 20; ++i) {
            for (const v of dirs) {
                await fs.mkdir(v, {recursive: true});
            }
            const writings = Promise.all(dirs.map(write_files));
            await file_meta_cache.remove_dir_meta_cache(notes_meta_root, uid, notes_thumbnails_root);
            await writings;
            for (const v of dirs) {
                assert.equal(await exists(v), false);
            }
        }
    });

    it('removes a note cache directory and prunes empty parents', async function () {
        const file = path.join(notes_root, '20260509_121542', 'files', 'a.txt');
        const thumbnail = path.join(notes_thumbnails_root, 'v3', '1024', 'notes', '20260509_121542', 'files', 'a.txt');
        const marker = path.join(notes_thumbnails_root, '.gitkeep');
        await fs.writeFile(file, 'abc');
        await fs.mkdir(path.dirname(thumbnail), {recursive: true});
        await fs.writeFile(thumbnail, 'thumbnail');
        await fs.writeFile(marker, '');

        await file_meta_cache({
            notes_root,
            notes_meta_root,
            relative: '20260509_121542/files/a.txt',
        });

        await file_meta_cache.remove_dir_meta_cache(notes_meta_root, '20260509_121542', notes_thumbnails_root);

        assert.equal(await exists(path.join(notes_meta_root, '20260509_121542')), false);
        assert.equal(await exists(notes_meta_root), true);
        assert.equal(await exists(thumbnail), false);
        assert.equal(await exists(marker), true);
    });

    async function read_meta(name, contents = null) {
        const relative = `20260509_121542/files/${name}`;
        if (contents !== null) {
            await fs.writeFile(path.join(notes_root, relative), contents);
        }
        return file_meta_cache({notes_root, notes_meta_root, relative});
    }

    // A file, and what version 3 wrote down about it.
    async function write_earlier(name, contents, meta) {
        const relative = `20260509_121542/files/${name}`;
        const meta_file = path.join(notes_meta_root, `${relative}.json`);
        await fs.writeFile(path.join(notes_root, relative), contents);
        const {size, mtimeMs} = await fs.stat(path.join(notes_root, relative));
        await fs.mkdir(path.dirname(meta_file), {recursive: true});
        await fs.writeFile(meta_file, JSON.stringify({cache_version: 3, ...meta, source: {size, mtime_ms: Math.floor(mtimeMs), relative}}));
    }
});

function picture(width, height)
{
    return sharp({create: {width, height, channels: 3, background: '#36c'}});
}

// A PNG that says it has several frames: this part comes right after the head, which is 33 bytes long.
function moving(png)
{
    const frames = Buffer.from([0, 0, 0, 8, ...Buffer.from('acTL'), 0, 0, 0, 1, 0, 0, 0, 0]);
    return Buffer.concat([png.subarray(0, 33), frames, uint32(zlib.crc32(frames.subarray(4))), png.subarray(33)]);
}

function with_png_size(png, width, height)
{
    const out = Buffer.from(png);
    uint32(width).copy(out, 16);
    uint32(height).copy(out, 20);
    uint32(zlib.crc32(out.subarray(12, 29))).copy(out, 29);
    return out;
}

function uint32(value)
{
    const out = Buffer.alloc(4);
    out.writeUInt32BE(value);
    return out;
}

// Forty files, one after another, or as many as come before the folder is gone.
async function write_files(dir)
{
    try {
        for (let i = 0; i < 40; ++i) {
            await fs.writeFile(path.join(dir, String(i)), 'x');
        }
    }
    catch (error) {
        assert.equal(error.code, 'ENOENT');
    }
}

function sha256(value)
{
    return crypto.createHash('sha256').update(value).digest('hex');
}

async function exists(file)
{
    try {
        await fs.access(file);
        return true;
    }
    catch {
        return false;
    }
}
