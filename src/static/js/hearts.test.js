const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const UID = '20261201_100000';
const PATH = 'apps/mini-player/hearts.json';

describe('hearts', function () {
    let files;
    let failures;
    let told;
    let timeouts;
    let page;

    // The scripts are classic ones: their functions become properties of the context.
    beforeEach(function () {
        files = {};
        failures = [];
        told = [];
        timeouts = [];
        page = vm.createContext({
            Blob,
            BroadcastChannel: class {
                postMessage(v) {
                    told.push(v);
                }
            },
            navigator: {},
            api_note_file_url: (note_uid, path) => path,
            api_notes_move_file: move_file,
            api_notes_put_file: put_file,
            failures_add: v => failures.push(v),
            failures_remove: function () {},
            http_get_utf8: get_file,
        });
        for (const name of ['in-turn', 'hearts']) {
            vm.runInContext(fs.readFileSync(`${__dirname}/${name}.js`, 'utf8'), page);
        }
    });

    it('gives null for a note without hearts', async function () {
        assert.equal(await page.hearts_load(UID), null);
        files[PATH] = '';
        assert.equal(await page.hearts_load(UID), null);
    });
    it('adds the first heart', async function () {
        await page.hearts_save(make_item('song.mp3', 1));
        assert.deepEqual(stored(), {version: 1, tracks: {'song.mp3': {sha256: 'abc', hearts: [make_heart(1)]}}});
    });
    it('keeps hearts given at the same time', async function () {
        await Promise.all([1, 2, 3].map(v => page.hearts_save(make_item('song.mp3', v))));
        assert.deepEqual(stored().tracks['song.mp3'].hearts, [1, 2, 3].map(make_heart));
    });
    it('adds to what another page has written meanwhile', async function () {
        await page.hearts_save(make_item('song.mp3', 1));
        files[PATH] = JSON.stringify({version: 1, tracks: {'other.mp3': {sha256: 'def', hearts: [make_heart(2)]}}});
        await page.hearts_save(make_item('song.mp3', 3));
        assert.deepEqual(Object.keys(stored().tracks), ['other.mp3', 'song.mp3']);
    });
    it('writes nothing when the hearts cannot be read', async function () {
        files[PATH] = JSON.stringify({version: 1, tracks: {'song.mp3': {sha256: 'abc', hearts: [make_heart(1)]}}});
        const before = files[PATH];
        page.http_get_utf8 = async function () {
            throw new Error('Bad Gateway');
        };
        await assert.rejects(page.hearts_save(make_item('song.mp3', 2)), /Bad Gateway/);
        assert.equal(files[PATH], before);
        assert.deepEqual(told, []);
    });
    it('adds a heart sent once more only once', async function () {
        const item = make_item('song.mp3', 1);
        await page.hearts_save(item);
        await page.hearts_save({...item, is_sent: true});
        assert.equal(stored().tracks['song.mp3'].hearts.length, 1);
    });
    it('keeps two hearts of the same moment', async function () {
        await page.hearts_save(make_item('song.mp3', 1));
        await page.hearts_save(make_item('song.mp3', 1));
        assert.equal(stored().tracks['song.mp3'].hearts.length, 2);
    });
    it('tells the other tabs', async function () {
        await page.hearts_save(make_item('song.mp3', 1));
        assert.deepEqual(told, [UID]);
    });
    it('puts a damaged file aside and says so', async function () {
        for (const text of ['{"version": 1, "tra', '[]', 'null', '{"tracks": {"song.mp3": {"hearts": 5}}}']) {
            files = {[PATH]: text};
            failures = [];
            await assert.rejects(page.hearts_load(UID), {is_damaged: true});
            assert.deepEqual(files, {[PATH]: text});
            await page.hearts_save(make_item('song.mp3', 1));
            const [aside] = Object.keys(files).filter(v => v !== PATH);
            assert.match(aside, /^apps\/mini-player\/hearts\.broken-\d+\.json$/);
            assert.equal(files[aside], text);
            assert.equal(stored().tracks['song.mp3'].hearts.length, 1);
            assert.equal(failures.length, 1);
        }
    });

    it('gives every request a time limit: the next heart waits for it', async function () {
        files[PATH] = 'damaged';
        await page.hearts_save(make_item('song.mp3', 1));
        assert.deepEqual(timeouts, [30000, 30000, 30000]);
    });

    async function get_file(path, {timeout}) {
        timeouts.push(timeout);
        if (!(path in files)) {
            throw Object.assign(new Error('Not Found'), {response: {status: 404}});
        }
        return files[path];
    }
    async function put_file({path, file, timeout}) {
        timeouts.push(timeout);
        files[path] = await file.text();
    }
    async function move_file({path, destination, timeout}) {
        timeouts.push(timeout);
        files[destination] = files[path];
        delete files[path];
    }
    function stored() {
        return JSON.parse(files[PATH]);
    }
});

function make_heart(position)
{
    return {at: `2026-12-01T10:00:0${position}.000Z`, position};
}

function make_item(file_path, position)
{
    return {note_uid: UID, file_path, sha256: 'abc', heart: make_heart(position)};
}
