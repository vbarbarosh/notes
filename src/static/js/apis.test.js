const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const UID = '20261201_100000';
const UID2 = '20261201_100001';

// apis.js is a classic script: its functions become properties of the context.
describe('what is asked for a note that is still being made', function () {
    it('waits for the uid that the server gives it', async function () {
        const requests = [];
        const page = vm.createContext({
            document: {addEventListener: () => {}},
            http_post_json: (url, body) => requests.push(`${url} ${body.note_uid}`),
            http_post_multipart: v => requests.push(v),
            window: {addEventListener: () => {}},
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/apis.js`, 'utf8'), page);
        let resolve;
        vm.runInContext('new_note_uids', page).set('new_1', new Promise(v => resolve = v));
        ask('new_1');
        ask(UID2);
        await pause();
        assert.deepEqual(requests.splice(0), paths(UID2));
        resolve(UID);
        await pause();
        assert.deepEqual(requests.splice(0), paths(UID));
        ask('new_1');
        await pause();
        assert.deepEqual(requests, paths(UID));

        function ask(note_uid) {
            page.api_notes_upload_file({note_uid, file: {}});
            page.api_files_upload_assemble({upload_id: 'x', note_uid});
            page.api_jobs_create({job_name: 'youtube-mp3', note_uid});
        }

        function paths(uid) {
            return [`/api/v1/notes/${uid}/files`, `/api/v1/files/upload/x/assemble ${uid}`, `/api/v1/jobs/youtube-mp3 ${uid}`];
        }
    });
});

describe('an upload in chunks', function () {
    it('is sent, put together and dropped at its own address', async function () {
        const requests = [];
        const page = vm.createContext({
            document: {addEventListener: () => {}},
            http_delete: v => requests.push(`DELETE ${v}`),
            http_post_json: v => requests.push(`POST ${v}`),
            http_post_multipart: v => requests.push(`POST ${v}`),
            window: {addEventListener: () => {}},
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/apis.js`, 'utf8'), page);
        await page.api_files_upload_start({filename: 'a', total_chunks: 1});
        await page.api_files_upload_chunk({upload_id: 'x', chunk_index: 0, chunk: {}});
        await page.api_files_upload_assemble({upload_id: 'x', note_uid: UID});
        await page.api_files_upload_remove('x');
        const url = '/api/v1/files/upload';
        assert.deepEqual(requests, [`POST ${url}/start`, `POST ${url}/x/chunk/0`, `POST ${url}/x/assemble`, `DELETE ${url}/x`]);
    });
});

describe('the address of a note', function () {
    it('holds any characters of its uid, which may be the name of a folder', async function () {
        const requests = [];
        const page = vm.createContext({
            Blob,
            axios: v => ask(`${v.method} ${v.url}`),
            document: {addEventListener: () => {}},
            http_data: v => v,
            http_get_json: ask,
            http_post_multipart: ask,
            http_put_multipart: ask,
            navigator: {},
            urlmod: v => v,
            window: {addEventListener: () => {}},
        });
        for (const name of ['apis', 'in-turn']) {
            vm.runInContext(fs.readFileSync(`${__dirname}/${name}.js`, 'utf8'), page);
        }
        const note_uid = `${UID}-50% #1?/x`;
        await page.api_notes_fetch(note_uid);
        await page.api_notes_update({note_uid, body: 'x'});
        await page.api_notes_remove({note_uid});
        await page.api_notes_upload_file({note_uid, file: {}});
        await page.api_notes_files_list({note_uid});
        await page.api_notes_put_file({note_uid, path: 'a b/#.txt'});
        const url = `/api/v1/notes/${UID}-50%25%20%231%3F%2Fx`;
        assert.deepEqual(requests, [url, `PATCH ${url}`, `DELETE ${url}`, `${url}/files`, `${url}/files`, `${url}/files/a%20b/%23.txt`]);

        function ask(v) {
            requests.push(v);
        }
    });
});

describe('the changes of a note', function () {
    let answers;
    let handlers;
    let keepalives;
    let page;
    let requests;

    beforeEach(function () {
        answers = [];
        handlers = {};
        keepalives = [];
        requests = [];
        page = vm.createContext({
            Blob,
            axios: function ({method, url, data, adapter, fetchOptions}) {
                assert.equal(adapter, 'fetch');
                assert.equal(fetchOptions.cache, 'no-store');
                keepalives.push(fetchOptions.keepalive);
                requests.push([method, data?.body, url.endsWith(UID2) && 'of the second'].filter(Boolean).join(' '));
                return new Promise(v => answers.push(v));
            },
            document: {addEventListener: on_event, visibilityState: 'visible'},
            http_data: v => v,
            navigator: {},
            window: {addEventListener: on_event},
        });
        for (const name of ['apis', 'in-turn']) {
            vm.runInContext(fs.readFileSync(`${__dirname}/${name}.js`, 'utf8'), page);
        }
    });

    it('go one after another', async function () {
        const promises = ['one', 'two'].map(update);
        await pause();
        assert.deepEqual(requests, ['PATCH one']);
        await answer();
        assert.deepEqual(requests, ['PATCH one', 'PATCH two']);
        await answer();
        await Promise.all(promises);
    });
    it('are sent when the page is left: the last one that waits, and none later', async function () {
        const promises = ['one', 'two', 'three'].map(update);
        await pause();
        handlers.pagehide();
        assert.deepEqual(requests, ['PATCH one', 'PATCH three']);
        await answer();
        await Promise.all(promises);
        assert.deepEqual(requests, ['PATCH one', 'PATCH three']);
    });
    it('are not sent again when the page is left', async function () {
        const promise = update('one');
        await pause();
        handlers.pagehide();
        await answer();
        await promise;
        handlers.pagehide();
        assert.deepEqual(requests, ['PATCH one']);
    });
    it('go on after the page was brought back', async function () {
        update('one');
        update('two');
        await pause();
        handlers.pagehide();
        await answer();
        update('three');
        await pause();
        assert.deepEqual(requests, ['PATCH one', 'PATCH two', 'PATCH three']);
    });
    it('are sent when the page is hidden, and again in their turn: it may be closed next, or stay', async function () {
        update('one');
        update('two');
        update('three');
        await pause();
        handlers.visibilitychange();
        assert.deepEqual(requests, ['PATCH one']);
        page.document.visibilityState = 'hidden';
        handlers.visibilitychange();
        assert.deepEqual(requests, ['PATCH one', 'PATCH three']);
        await answer();
        assert.deepEqual(requests, ['PATCH one', 'PATCH three', 'PATCH two']);
    });
    it('are deletions too: sent when the page is left, but never twice', async function () {
        update('one');
        page.api_notes_remove({note_uid: UID});
        await pause();
        page.document.visibilityState = 'hidden';
        handlers.visibilitychange();
        assert.deepEqual(requests, ['PATCH one']);
        handlers.pagehide();
        assert.deepEqual(requests, ['PATCH one', 'DELETE']);
        await answer();
        assert.deepEqual(requests, ['PATCH one', 'DELETE']);
    });
    it('outlive the page as far as browsers let them: 64 KB of all that is on its way', async function () {
        const promise = update('я'.repeat(25000));
        page.api_notes_update({note_uid: UID2, body: 'я'.repeat(6000)});
        await pause();
        assert.deepEqual(keepalives, [true, false]);
        await answer();
        await promise;
        update('я'.repeat(25000));
        await pause();
        assert.deepEqual(keepalives, [true, false, true]);
    });

    function on_event(name, fn) {
        handlers[name] = fn;
    }

    function update(body) {
        return page.api_notes_update({note_uid: UID, body});
    }

    // To the request that waits longest.
    async function answer() {
        answers.shift()();
        await pause();
    }
});

describe('api_jobs_confirm', function () {
    it('takes a job for confirmed that is gone already, when the list says the same', async function () {
        const gone = Object.assign(new Error('404'), {response: {status: 404}});
        assert.equal(await confirm(gone, async () => ({items: [{uid: 'other'}]})), 'confirmed');
        assert.equal(await confirm(gone, async () => ({items: [{uid: 'x'}]})), '404');
        assert.equal(await confirm(gone, () => Promise.reject(new Error('no list'))), '404'); // a proxy without its server
        assert.equal(await confirm(new Error('Network Error'), null), 'Network Error');
    });

    function confirm(error, load_list) {
        const page = vm.createContext({
            document: {addEventListener: () => {}},
            http_get_json: v => (v === '/api/v1/jobs') ? load_list() : assert.fail(v),
            http_post_json: () => Promise.reject(error),
            urlmod: v => v,
            window: {addEventListener: () => {}},
        });
        for (const name of ['apis', 'in-turn']) {
            vm.runInContext(fs.readFileSync(`${__dirname}/${name}.js`, 'utf8'), page);
        }
        return page.api_jobs_confirm({job_uid: 'x'}).then(() => 'confirmed', e => e.message);
    }
});

function pause()
{
    return new Promise(v => setTimeout(v, 1));
}
