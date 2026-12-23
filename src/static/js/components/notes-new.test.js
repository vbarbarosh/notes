const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const A = '20261201_100000';
const B = '20261201_100001';

// notes-new.js is a classic script: the field is made here without a page, and the server answers when the test says so.
describe('notes-new', function () {
    let composer;
    let emitted;
    let page;
    let requests; // without an answer yet

    beforeEach(function () {
        emitted = [];
        requests = [];
        page = vm.createContext({
            Blob,
            NEW_BODY_STORAGE_KEY: 'notes.new_body',
            Vue: {reactive: v => v},
            api_notes_create: v => ask(`make ${JSON.stringify(v.body)}`),
            api_notes_update: v => ask(`text of ${v.note_uid}: ${v.body}`),
            app: {component: (name, options) => composer = make_composer(options)},
            clearTimeout,
            console: {warn: () => {}},
            do_upload_file: (note_uid, file) => ask(`${file.name} to ${note_uid}`),
            document: {},
            load_typed: (key, otherwise) => otherwise,
            localStorage: {},
            matchMedia: () => ({matches: true}),
            navigator: {},
            new_note_uids: new Map(),
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/../utils.js`, 'utf8'), page);
        vm.runInContext(fs.readFileSync(`${__dirname}/../server-message.js`, 'utf8'), page);
        vm.runInContext(fs.readFileSync(`${__dirname}/../check-note-text.js`, 'utf8'), page);
        page.css = function () {};
        vm.runInContext(fs.readFileSync(`${__dirname}/notes-new.js`, 'utf8'), page);
    });

    it('asks for a note with its text, under a name of its own till the server has given it one', async function () {
        send('brand new');
        await pause();
        assert.deepEqual(waiting(), ['make "brand new"']);
        assert.equal(composer.new_body, '');
        const {uid, note_uid} = last('create-start');
        assert.match(uid, /^\d{8}_\d{6}_\d+$/);
        assert.equal(note_uid, null);
        await answer('make "brand new"', {uid: A});
        assert.equal(await page.new_note_uids.get(uid), A);
        assert.deepEqual([last('create-done').uid, last('create-done').note_uid], [uid, A]);
        send('another');
        assert.notEqual(last('create-start').uid, uid);
    });
    it('makes one note for the files of two goes, and gives it its text', async function () {
        choose('one.txt');
        choose('two.txt');
        await pause();
        assert.deepEqual(waiting(), ['make ""']);
        await answer('make ""', {uid: A});
        assert.deepEqual(waiting(), [`one.txt to ${A}`, `two.txt to ${A}`]);
        await answer(`one.txt to ${A}`, {path: 'one.txt'});
        send('with two files');
        await pause();
        assert.deepEqual(waiting(), [`two.txt to ${A}`, `text of ${A}: with two files`]);
        assert.equal(last('create-start').note_uid, A);
        assert.deepEqual([composer.new_body, composer.chips.length, composer.rows.length], ['', 0, 0]);
        await answer(`text of ${A}: with two files`);
        assert.equal(last('create-done').pending_create, true);
        await answer(`two.txt to ${A}`, {path: 'two.txt'});
        assert.deepEqual(last('files-done').files.map(v => v.path), ['one.txt', 'two.txt']);
    });
    it('hears of a file that is chosen once more', function () {
        assert.equal(choose('one.txt').value, '');
    });
    it('shows a text from another place before the one written here', function () {
        composer.show_body('half a note\n');
        assert.equal(composer.new_body, 'half a note');
        composer.show_body('and another');
        assert.equal(composer.new_body, 'and another\n\nhalf a note');
    });
    it('takes back what the server refused, with what was written since, and sends it under the same name', async function () {
        send('brand new');
        await fail('make "brand new"', 500);
        const {uid, draft, body, error} = last('create-fail');
        assert.equal(body, 'brand new');
        assert.equal(composer.is_unsaved, false);
        composer.new_body = 'written since';
        choose('one.txt');
        await composer.restore({draft, body: 'brand new and more', error});
        assert.equal(composer.new_body, 'brand new and more\n\nwritten since');
        assert.deepEqual(composer.chips.map(v => v.name), ['one.txt']);
        assert.equal(composer.notice.text, 'The note was not saved: the server refused (500). It is back in the field.');
        assert.equal(draft.uid, uid);
        send('once more');
        assert.equal(last('create-start').uid, uid);
        await answer('make ""', {uid: B}, 1);
        assert.equal(await page.new_note_uids.get(uid), B);
    });
    it('tells why the server refused, in its words when it has some', async function () {
        const items = [
            [{error: 'The text is longer than 1 MB: attach it as a file'}, 'The text is longer than 1 MB: attach it as a file'],
            ['Page not found', 'Page not found'],
            ['<html>Too large</html>', '413'],
            [undefined, '413'],
        ];
        for (const [data, expected] of items) {
            send('brand new');
            await fail('make "brand new"', 413, data);
            await composer.restore(last('create-fail'));
            assert.equal(composer.notice.text, `The note was not saved: the server refused (${expected}). It is back in the field.`);
        }
    });
    it('leaves a text that is too long in the field, and shows and sends nothing of it', async function () {
        const text = 'a'.repeat(1024*1024 + 1);
        send(text);
        await pause();
        assert.deepEqual([waiting(), emitted], [[], []]);
        assert.equal(composer.new_body, text);
        assert.equal(composer.notice.text, 'The note was not saved. The text is longer than 1 MB: attach it as a file.');
    });
    it('gives the files to a new note when theirs was deleted', async function () {
        choose('one.txt');
        await answer('make ""', {uid: A});
        await answer(`one.txt to ${A}`, {path: 'one.txt', url: 'of the deleted note'});
        send('brand new');
        await fail(`text of ${A}: brand new`, 404);
        await composer.restore(last('create-fail'));
        await answer('make ""', {uid: B});
        assert.deepEqual(waiting(), [`one.txt to ${B}`]);
        composer.submit();
        assert.deepEqual(last('create-start').files.map(v => v.url), ['']);
        await pause();
        assert.deepEqual(waiting(), [`one.txt to ${B}`, `text of ${B}: brand new`]);
    });
    it('keeps the note of its files when only the text was refused', async function () {
        choose('one.txt');
        await answer('make ""', {uid: A});
        await answer(`one.txt to ${A}`, {path: 'one.txt'});
        send('brand new');
        await fail(`text of ${A}: brand new`, 500);
        await composer.restore(last('create-fail'));
        composer.submit();
        await pause();
        assert.deepEqual(waiting(), [`text of ${A}: brand new`]);
    });
    it('misses no file of a note that was deleted', async function () {
        choose('one.txt');
        await answer('make ""', {uid: A});
        send('brand new');
        await answer(`text of ${A}: brand new`);
        composer.forget_files(B);
        assert.equal(composer.is_unsaved, true);
        composer.forget_files(A);
        await fail(`one.txt to ${A}`, 404);
        assert.deepEqual([composer.rows.length, composer.is_unsaved], [0, false]);
    });

    // As the dialog of the clip gives it.
    function choose(name) {
        const out = {files: [{name, size: 1, type: 'text/plain'}], value: `C:\\fakepath\\${name}`};
        composer.onFileSelect({target: out});
        return out;
    }

    function send(text) {
        composer.new_body = text;
        composer.submit();
    }

    function last(name) {
        return emitted.findLast(v => v.name === name).value;
    }

    function ask(what) {
        return new Promise((resolve, reject) => requests.push({what, resolve, reject}));
    }

    function waiting() {
        return requests.map(v => v.what);
    }

    // `i`, when several alike wait: 0 for the one that was asked for first.
    async function answer(what, value, i = 0) {
        await pause();
        take(what, i).resolve(value);
        await pause();
    }

    async function fail(what, status, data) {
        await pause();
        take(what).reject(Object.assign(new Error('refused'), {response: {status, data}}));
        await pause();
    }

    function take(what, i = 0) {
        const found = requests.filter(v => v.what === what)[i];
        assert.ok(found, `${what} is not among ${JSON.stringify(waiting())}`);
        requests.splice(requests.indexOf(found), 1);
        return found;
    }

    // What Vue makes of the component, without the page.
    function make_composer({data, computed, methods}) {
        const values = {
            ...data.call({}),
            $emit: (name, value) => emitted.push({name, value}),
            $refs: {textarea: {focus: () => {}}},
        };
        return new Proxy(values, {
            get: function (target, name, instance) {
                return computed[name] ? computed[name].call(instance) : (methods[name]?.bind(instance) ?? target[name]);
            },
        });
    }
});

// Till all that follows from an answer is done.
function pause()
{
    return new Promise(v => setTimeout(v, 1));
}
