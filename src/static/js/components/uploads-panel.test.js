const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const {setImmediate: tick} = require('timers/promises');

// Classic scripts: their functions become properties of the context.
let panel;
let messages = [];
let requests = [];
const listeners = {};
const page = vm.createContext({
    Vue: {reactive: v => v},
    api_files_upload_assemble: async v => v,
    api_files_upload_chunk: async function () {},
    api_files_upload_start: async v => requests.push(v) && {upload_id: 'x'},
    api_notes_upload_file: v => new Promise((resolve, reject) => requests.push({...v, resolve, reject})),
    app: {component: (name, options) => panel = options},
    console: {warn: function () {}},
    document: {},
    failures_add: v => messages.push(v),
    localStorage: {},
    window: {
        addEventListener: function (type, fn) {
            listeners[type] = fn;
        },
        removeEventListener: function (type) {
            delete listeners[type];
        },
    },
});
vm.runInContext(fs.readFileSync(`${__dirname}/../utils.js`, 'utf8'), page);
page.css = function () {};
vm.runInContext(fs.readFileSync(`${__dirname}/uploads-panel.js`, 'utf8'), page);
const uploads = vm.runInContext('uploads', page);

describe('uploads-panel', function () {
    beforeEach(function () {
        messages = [];
        requests = [];
    });
    it('uploads four files at a time, and a new one takes the row of the one that ended', async function () {
        const done = page.do_upload_files('note', make_files(6), async function () {});
        await tick();
        assert.deepEqual(rows(), ['1.txt', '2.txt', '3.txt', '4.txt']);
        assert.equal(uploads.count, 6);
        requests[1].resolve();
        await tick();
        assert.deepEqual(rows(), ['1.txt', '5.txt', '3.txt', '4.txt']);
        assert.equal(uploads.count, 5);
        await answer_all();
        await done;
        assert.equal(requests.length, 6);
        assert.deepEqual([rows(), uploads.count, messages], [[], 0, []]);
    });
    it('tells once what failed, and tries only that again', async function () {
        let refreshed = 0;
        const done = page.do_upload_files('note', make_files(3), async () => ++refreshed);
        await tick();
        requests[0].resolve();
        requests[1].reject(Object.assign(new Error('507'), {response: {status: 507}}));
        requests[2].resolve();
        await done;
        assert.equal(refreshed, 1);
        assert.deepEqual(messages.map(v => [v.title, v.error.message]), [['Not uploaded, 1 of 3 files: 2.txt', '507']]);
        requests = [];
        const again = messages[0].retry();
        await tick();
        assert.deepEqual(requests.map(v => v.file.name), ['2.txt']);
        await answer_all();
        await again;
        assert.equal(messages.length, 1);
    });
    it('names twenty of the files that failed', async function () {
        const done = page.do_upload_files('note', make_files(23), () => assert.fail('nothing to refresh'));
        await answer_all(Object.assign(new Error('500'), {response: {status: 500}}));
        await done;
        assert.match(messages[0].title, /^Not uploaded: 1\.txt, .*, 20\.txt and 3 more$/);
    });
    it('stops those that wait, lets the others end, and can go on', async function () {
        const done = page.do_upload_files('note', make_files(7), async function () {});
        await tick();
        panel.methods.click_stop();
        assert.equal(uploads.count, 4);
        await answer_all();
        await done;
        assert.equal(requests.length, 4);
        assert.deepEqual(messages.map(v => [v.title, v.error.message]), [['Not uploaded, 3 of 7 files: 5.txt, 6.txt, 7.txt', 'Stopped']]);
        const again = messages[0].retry();
        await answer_all();
        await again;
        assert.deepEqual(requests.map(v => v.file.name), ['1.txt', '2.txt', '3.txt', '4.txt', '5.txt', '6.txt', '7.txt']);
        assert.equal(uploads.count, 0);
    });
    it('says that a file could not be read, and reads it anew for the next try', async function () {
        const entry = {
            isFile: true,
            name: 'a.txt',
            fullPath: '/b/a.txt',
            file: refuse,
        };
        await page.do_upload_files('note', [entry], async function () {});
        assert.deepEqual([requests.length, uploads.count, messages[0].title, messages[0].error.message], [0, 0, 'Not uploaded: a.txt', 'The browser could not read it']);
        entry.file = function (resolve) {
            resolve(make_file('a.txt'));
        };
        const again = messages[0].retry();
        await tick();
        assert.equal(requests[0].file.fullPath, '/b/a.txt');
        await answer_all();
        await again;
    });
    it('does not send a file that the browser cannot read', async function () {
        const locked = {...make_file('locked.txt'), slice: () => ({arrayBuffer: refuse_reading})};
        const gone = {...make_file('gone.txt'), size: 0, arrayBuffer: refuse_reading}; // a browser says 0 of it
        for (const file of [locked, gone]) {
            await assert.rejects(page.do_upload_file('note', file), {is_unreadable: true, message: 'The browser could not read it'});
        }
        assert.deepEqual([requests.length, uploads.count], [0, 0]);
    });
    it('sends an empty file, and reads no more than a byte of another before', async function () {
        const empty = {...make_file('empty.txt'), size: 0, arrayBuffer: async function () {}};
        const big = {...make_file('big.txt'), arrayBuffer: () => assert.fail('all of it is read')};
        const done = Promise.all([empty, big].map(v => page.do_upload_file('note', v)));
        await answer_all();
        await done;
        assert.deepEqual(requests.map(v => v.file), [empty, big]);
    });
    it('says that a folder is empty', async function () {
        await page.do_upload_files('note', [make_folder('photos')], () => assert.fail('nothing to refresh'));
        assert.deepEqual(messages.map(v => [v.title, v.error.message, v.retry]), [['Not uploaded: photos', 'The folder is empty', undefined]]);
    });
    it('sends a file in pieces under the path of its folder', async function () {
        const file = {...make_file('film.bin'), size: 51*1024*1024, fullPath: '/films/summer/film.bin'};
        await page.do_upload_file('note', file);
        await page.do_upload_file('note', {...file, fullPath: undefined});
        assert.deepEqual(requests.map(v => v.filename), ['/films/summer/film.bin', 'film.bin']);
    });
    it('asks before the page is left while files are on their way', function () {
        const {is_busy} = panel.computed;
        const vm = panel.methods;
        assert.deepEqual([is_busy.call({uploads: {count: 0}}), is_busy.call({uploads: {count: 1}})], [false, true]);
        panel.watch.is_busy.call(vm, true);
        const event = {preventDefault: () => event.is_prevented = true};
        listeners.beforeunload(event);
        assert.equal(event.is_prevented, true);
        panel.watch.is_busy.call(vm, false);
        assert.equal(listeners.beforeunload, undefined);
    });
});

describe('get_event_files', function () {
    const entry = {isFile: true, name: 'a.txt'};
    const folder = {isDirectory: true, name: 'photos'};
    const file = {name: 'a.txt'};
    const picture = {name: 'image.png'};
    const items = [
        {webkitGetAsEntry: () => entry, getAsFile: () => file},
        {webkitGetAsEntry: () => folder, getAsFile: () => null},
        {webkitGetAsEntry: () => null, getAsFile: () => null}, // words
        {webkitGetAsEntry: () => null, getAsFile: () => picture},
    ];
    it('gives what was dropped, with or without an entry', function () {
        assert.deepEqual([...page.get_event_files({dataTransfer: {items}})], [entry, folder, picture]);
    });
    it('gives what was pasted, of a file the file itself', function () {
        assert.deepEqual([...page.get_event_files({clipboardData: {items}})], [file, folder, picture]);
    });
    it('gives what was chosen, with the path inside the chosen folder', function () {
        const files = [{name: 'a.txt', webkitRelativePath: ''}, {name: 'b.txt', webkitRelativePath: 'photos/b.txt'}];
        assert.deepEqual([...page.get_event_files({target: {files}})].map(v => v.fullPath), ['/a.txt', '/photos/b.txt']);
    });
});

describe('read_folders', function () {
    it('gives all the files of a folder, in the order of their names', async function () {
        const deep = make_folder('deep', [{isFile: true, name: 'z.txt'}]);
        const photos = make_folder('photos', [...make_entries(250).reverse(), deep]);
        const {files, unread} = await page.read_folders([{isFile: true, name: 'first.txt'}, photos, {name: 'a file'}]);
        assert.deepEqual([...files].map(v => v.name), ['first.txt', 'a file', ...make_entries(250).map(v => v.name), 'z.txt']);
        assert.equal(unread.length, 0);
    });
    it('names the folder that cannot be read, and gives the rest', async function () {
        const locked = {...make_folder('locked'), createReader: () => ({readEntries: refuse})};
        const {files, unread} = await page.read_folders([make_folder('photos', [...make_entries(2), locked])]);
        assert.deepEqual([...files].map(v => v.name), ['1.txt', '2.txt']);
        assert.deepEqual([...unread], [locked]);
    });
});

function make_file(name)
{
    return {name, size: 1, slice: () => ({arrayBuffer: async function () {}})};
}

function make_files(count)
{
    return Array.from({length: count}, (v, i) => make_file(`${i + 1}.txt`));
}

function make_entries(count)
{
    return Array.from({length: count}, (v, i) => ({isFile: true, name: `${i + 1}.txt`}));
}

// How a browser answers for a file or a folder that it cannot read.
function refuse(resolve, reject)
{
    reject(new Error('locked'));
}

async function refuse_reading()
{
    throw new Error('locked');
}

function make_folder(name, entries = [])
{
    return {
        isDirectory: true,
        name,
        createReader: function () {
            const rest = [...entries];
            return {
                readEntries: function (resolve) {
                    resolve(rest.splice(0, 100));
                },
            };
        },
    };
}

function rows()
{
    return uploads.rows.map(v => v.name);
}

// Answers the requests there are, and those that come after them.
async function answer_all(error = null)
{
    await tick();
    for (let i = 0; i < requests.length; ++i) {
        if (error) {
            requests[i].reject(error);
        }
        else {
            requests[i].resolve();
        }
        await tick();
    }
}
