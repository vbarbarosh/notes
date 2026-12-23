const assert = require('assert');
const fs = require('fs/promises');
const make_thumbnail = require('./make_thumbnail');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

describe('make_thumbnail', function () {
    this.timeout(20000);
    let root;
    let dir;
    let source_file;

    beforeEach(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-thumbnail-'));
        dir = path.join(root, 'thumbnails', '100', 'photo');
        source_file = path.join(root, 'photo');
    });

    afterEach(async function () {
        await fs.rm(root, {force: true, recursive: true});
    });

    it('is as wide as it is asked to be, and no wider than the picture', async function () {
        await fs.writeFile(source_file, await picture(300, 200).png().toBuffer());
        assert.deepEqual(await size_of(await make('a.png', 'png', 100)), [100, 67]);
        assert.deepEqual(await size_of(await make('b.png', 'png', 1000)), [300, 200]);
    });

    it('is turned the way the camera was held, but not of a WebP: no browser turns one', async function () {
        for (const [format, size] of [['jpeg', [100, 150]], ['png', [100, 150]], ['webp', [100, 67]]]) {
            await fs.writeFile(source_file, await picture(300, 200).toFormat(format).withMetadata({orientation: 6}).toBuffer());
            assert.deepEqual(await size_of(await make('a', format, 100)), size, format);
        }
    });

    it('shows what there is of a damaged picture', async function () {
        for (const format of ['gif', 'jpeg', 'png']) {
            const whole = await noise(300, 200).toFormat(format).toBuffer();
            await fs.writeFile(source_file, whole.subarray(0, whole.length*0.6));
            assert.equal(await is_whole(source_file), false, format);
            const file = await make('a', format, 100);
            assert.equal(await is_whole(file), true, format);
            assert.deepEqual(await size_of(file), [100, 67], format);
        }
    });

    it('leaves nothing when it fails', async function () {
        await fs.writeFile(source_file, 'no picture');
        await assert.rejects(make('a.png', 'png', 100), /unsupported image format/);
        assert.deepEqual(await fs.readdir(dir), []);

        await fs.writeFile(source_file, await picture(300, 200).png().toBuffer());
        await fs.mkdir(path.join(dir, 'taken.png', 'x'), {recursive: true});
        await assert.rejects(make('taken.png', 'png', 100), /EISDIR|ENOTEMPTY/);
        assert.deepEqual(await fs.readdir(dir), ['taken.png']);
    });

    it('has its name only when it is whole', async function () {
        await fs.writeFile(source_file, await noise(1600, 1200).png().toBuffer());
        const sizes = new Set();
        let is_done = false;
        const makings = Promise.all([1, 2, 3].map(() => make('a.png', 'png', 1600))).finally(() => is_done = true);
        while (!is_done) {
            sizes.add((await fs.stat(path.join(dir, 'a.png')).catch(() => ({size: null}))).size);
        }
        const [file] = await makings;
        sizes.add((await fs.stat(file)).size);
        assert.equal(await is_whole(file), true);
        assert.equal(sizes.size, 2, Array.from(sizes).join()); // none yet, and the whole one
    });

    it('takes the place of what was made of the picture before', async function () {
        await fs.mkdir(path.join(dir, 'b.png'), {recursive: true});
        await fs.writeFile(path.join(dir, 'b.png', 'x.png'), 'x');
        await fs.writeFile(path.join(dir, 'old.png'), 'x');
        await fs.writeFile(path.join(dir, 'of-another-request.tmp'), 'x');
        await fs.writeFile(source_file, await picture(30, 20).png().toBuffer());
        await make('new.png', 'png', 100);
        assert.deepEqual((await fs.readdir(dir)).toSorted(), ['new.png', 'of-another-request.tmp']);
    });

    async function make(name, format, size) {
        const thumbnail_file = path.join(dir, name);
        await make_thumbnail({source_file, thumbnail_file, format, size});
        return thumbnail_file;
    }
});

function picture(width, height)
{
    return sharp({create: {width, height, channels: 3, background: '#36c'}});
}

function noise(width, height)
{
    return sharp({create: {width, height, channels: 3, noise: {type: 'gaussian', mean: 128, sigma: 30}}});
}

async function size_of(file)
{
    const {width, height} = await sharp(await fs.readFile(file)).metadata();
    return [width, height];
}

async function is_whole(file)
{
    try {
        await sharp(await fs.readFile(file), {failOn: 'warning'}).raw().toBuffer();
        return true;
    }
    catch {
        return false;
    }
}
