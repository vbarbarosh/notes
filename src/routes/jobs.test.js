const assert = require('assert');
const child_process = require('child_process');
const fs = require('fs/promises');
const http = require('http');
const jobs_routes = require('./jobs');
const net = require('net');
const path = require('path');
const test_server = require('../helpers/test_server');
const {WebSocket} = require('ws');
const {mock} = require('node:test');
const {promisify} = require('util');

const NOTE_UID = '20260718_120000';

describe('jobs routes', function () {
    this.timeout(30000);
    let app;

    beforeEach(async function () {
        app = await test_server(jobs_routes);
        await fs.mkdir(path.join(app.user_dir, 'notes', NOTE_UID), {recursive: true});
        await fs.writeFile(path.join(app.user_dir, 'notes', NOTE_UID, 'README.md'), 'Test note\n');
    });

    afterEach(() => app.close());

    it('starts a job for a note of the user, and for nothing else', async function () {
        for (const note_uid of ['20260718_120001', `../notes/${NOTE_UID}`]) {
            assert.equal((await start_job(note_uid)).status, 404, note_uid);
        }
        for (const note_uid of ['', undefined]) {
            const response = await start_job(note_uid);
            assert.deepEqual([response.status, await response.json()], [400, {error: 'note_uid is required'}]);
        }

        const response = await start_job(NOTE_UID);
        assert.equal(response.status, 201);
        const {uid} = await response.json();

        await wait_until_finished([uid]);
        const [job] = (await (await app.send_json('GET', '/api/v1/jobs')).json()).items;
        assert.deepEqual([job.uid, job.note_uid, job.status], [uid, NOTE_UID, 'finished']);
    });

    it('gives jobs started at one moment a folder each', async function () {
        const responses = await Promise.all([1, 2, 3].map(() => start_job(NOTE_UID)));
        const uids = await Promise.all(responses.map(v => v.json().then(vv => vv.uid)));
        assert.equal(new Set(uids).size, 3);
        await wait_until_finished(uids);
    });

    it('keeps no reader of the events who was gone before they began', async function () {
        // A named pipe in place of a status holds the server where it looks for lost jobs.
        const pipe = path.join(app.user_dir, 'jobs', 'active', '20260718_120000-held', 'status.json');
        await fs.mkdir(path.dirname(pipe), {recursive: true});
        child_process.execFileSync('mkfifo', [pipe]);
        const heartbeats = mock.method(globalThis, 'setInterval');
        try {
            const request = http.get(`${app.base_url}/api/v1/jobs/events`).on('error', () => {});
            const file = await fs.open(pipe, 'w'); // open once the server reads it
            request.destroy();
            while (await promisify(app.server.getConnections).call(app.server)) {
                await new Promise(setImmediate);
            }
            await file.writeFile(JSON.stringify({status: 'running'}));
            await file.close();
            await new Promise(v => setTimeout(v, 50));
            assert.equal(heartbeats.mock.callCount(), 0);
        }
        finally {
            heartbeats.mock.restore();
        }
    });

    // The folder of a job comes here when it is over.
    async function wait_until_finished(uids) {
        const finished_root = path.join(app.user_dir, 'jobs', 'finished');
        let names = [];
        while (!uids.every(v => names.includes(v))) {
            await new Promise(v => setTimeout(v, 50));
            names = await fs.readdir(finished_root);
        }
    }

    function start_job(note_uid) {
        return app.send_json('POST', '/api/v1/jobs/youtube-thumbnails', {note_uid});
    }
});

describe('opening a terminal', function () {
    this.timeout(30000);
    const {NOTES_TERMINALS, SHELL} = process.env;
    let app;

    beforeEach(() => process.env.SHELL = 'true'); // a shell that ends at once

    afterEach(async function () {
        restore_env({NOTES_TERMINALS, SHELL});
        await app.close();
    });

    it('is refused until NOTES_TERMINALS turns it on', async function () {
        await run({user_uid: 'alice'});
        for (const value of [undefined, '', 'false', '0', 'no']) {
            restore_env({NOTES_TERMINALS: value});
            assert.deepEqual(await open_terminal(), {offered: false, status: 403}, String(value));
        }
    });

    it('is offered to a signed-in user once it is on', async function () {
        await run({user_uid: 'alice'});
        for (const value of ['true', '1', ' TRUE ']) {
            restore_env({NOTES_TERMINALS: value});
            assert.deepEqual(await open_terminal(), {offered: true, status: 201}, value);
        }
    });

    it('is refused without a user, even when it is on', async function () {
        await run({user_uid: null});
        restore_env({NOTES_TERMINALS: 'true'});
        assert.deepEqual(await open_terminal(), {offered: false, status: 403});
    });

    async function run({user_uid}) {
        app = await test_server(jobs_routes, {user_uid});
        await fs.mkdir(path.join(app.user_dir, 'notes', NOTE_UID), {recursive: true});
    }

    // What the list of jobs says, what the server answers; the job is over when it returns.
    async function open_terminal() {
        const {terminals: offered} = await (await app.send_json('GET', '/api/v1/jobs')).json();
        const {status} = await app.send_json('POST', '/api/v1/jobs/terminal', {note_uid: NOTE_UID});
        while ((await fs.readdir(path.join(app.user_dir, 'jobs', 'active'))).length) {
            await new Promise(v => setTimeout(v, 50));
        }
        return {offered, status};
    }
});

describe('the terminal of a job', function () {
    let server;

    beforeEach(async function () {
        server = http.createServer((req, res) => res.end('alive'));
        jobs_routes.attach_ws(server);
        await new Promise(v => server.listen(0, '127.0.0.1', v));
    });

    afterEach(() => new Promise(v => server.close(v)));

    it('closes a connection to a broken address, and the server goes on', async function () {
        for (const uid of ['%', '%E0%A4%A', '%2e%2e', '..', '20260718_120000-terminal']) {
            assert.equal(await upgrade(`/api/v1/jobs/${uid}/tty`), '', uid);
        }
        const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
        assert.equal(await response.text(), 'alive');
    });

    // What the server says before it closes the connection.
    function upgrade(url) {
        return new Promise(function (resolve, reject) {
            const socket = net.connect(server.address().port, '127.0.0.1');
            socket.setTimeout(1000, () => socket.destroy(new Error('The connection stays open')));
            let answer = '';
            socket.on('data', v => answer += v);
            socket.on('error', reject);
            socket.on('close', () => resolve(answer));
            socket.write(`GET ${url} HTTP/1.1\r\nHost: notes\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
        });
    }
});

describe('the connection of a terminal', function () {
    this.timeout(30000);
    const {NOTES_TERMINALS, SHELL} = process.env;
    let app;
    let job;

    afterEach(async function () {
        await end_shell();
        restore_env({NOTES_TERMINALS, SHELL});
        await app.close();
    });

    it('goes on where it was for a page that comes back', async function () {
        await run_shell('cat'); // a line that is typed comes twice: from the terminal, and from cat
        const first = connect(0);
        await type(first, 'one\n');
        await until(() => text(first) === 'one\r\none\r\n');
        first.ws.terminate();
        const other = connect(0);
        await type(other, 'two\n');
        await until(() => text(other) === 'one\r\none\r\ntwo\r\ntwo\r\n');
        const back = connect(10);
        await until(() => text(back) === 'two\r\ntwo\r\n');
        assert.equal(back.pieces[0].begin, 10);
        const last = connect(20); // it has missed nothing
        await type(last, 'three\n');
        await until(() => [other, back, last].every(v => text(v).endsWith('three\r\nthree\r\n')));
        assert.equal(text(last), 'three\r\nthree\r\n');
        for (const {pieces} of [other, back, last]) {
            const ends = pieces.map(v => v.begin + v.data.length);
            assert.deepEqual(pieces.slice(1).map(v => v.begin), ends.slice(0, -1));
            assert.equal(ends.at(-1), 34);
        }
    });

    it('begins with what is kept for one that is new, or was away for too long', async function () {
        await run_shell('seq 100000; exec cat');
        const size = 688895; // of the 100000 lines
        const first = connect(0);
        await until(() => first.pieces.length && first.pieces.at(-1).begin + first.pieces.at(-1).data.length === size);
        for (const since of [0, 5, -5, size + 1, 'x', '']) {
            const client = connect(since);
            await until(() => client.pieces.length);
            const [{data, begin}] = client.pieces;
            assert.equal(begin + data.length, size);
            assert.ok(data.endsWith('\r\n99999\r\n100000\r\n'));
            assert.ok(data.length > 200*1024 && data.length <= 256*1024, `${since}: ${data.length}`);
        }
    });

    it('is told when the shell has ended', async function () {
        await run_shell('cat');
        const client = connect(0);
        await type(client, '\x04');
        await until(() => client.code);
        assert.equal(client.code, 1000);
    });

    it('is not quiet for longer than half a minute', async function () {
        await run_shell('cat');
        mock.timers.enable({apis: ['setInterval']});
        const set = mock.method(globalThis, 'setInterval');
        const clear = mock.method(globalThis, 'clearInterval');
        try {
            const client = connect(0);
            await until(() => client.ws.readyState === WebSocket.OPEN);
            mock.timers.tick(60000);
            await until(() => client.heartbeats === 2);
            client.ws.close();
            await until(() => clear.mock.callCount()); // the server hears of it as well
            assert.deepEqual(clear.mock.calls.map(v => v.arguments[0]), set.mock.calls.map(v => v.result));
        }
        finally {
            clear.mock.restore();
            set.mock.restore();
            mock.timers.reset();
        }
    });

    async function run_shell(commands) {
        app = await test_server(jobs_routes, {user_uid: 'alice'});
        jobs_routes.attach_ws(app.server);
        await fs.mkdir(path.join(app.user_dir, 'notes', NOTE_UID), {recursive: true});
        const file = path.join(app.user_dir, 'shell');
        await fs.writeFile(file, `#!/bin/sh\n${commands}\n`, {mode: 0o755});
        restore_env({NOTES_TERMINALS: 'true', SHELL: file});
        job = await (await app.send_json('POST', '/api/v1/jobs/terminal', {note_uid: NOTE_UID})).json();
    }

    async function end_shell() {
        const client = connect(0);
        client.ws.on('error', function () {}); // when it has ended already
        await type(client, '\x04');
        while ((await fs.readdir(path.join(app.user_dir, 'jobs', 'active'))).length) {
            await new Promise(v => setTimeout(v, 50));
        }
    }

    function connect(since) {
        const query = new URLSearchParams({user: 'alice', token: job.tty_token, since});
        const ws = new WebSocket(`${app.base_url.replace('http', 'ws')}/api/v1/jobs/${job.uid}/tty?${query}`);
        const out = {ws, pieces: [], heartbeats: 0, code: null};
        ws.on('message', function (raw) {
            const msg = JSON.parse(raw);
            if (msg.type === 'heartbeat') {
                out.heartbeats++;
            }
            else {
                out.pieces.push(msg);
            }
        });
        ws.on('close', v => out.code = v);
        return out;
    }

    async function type(client, data) {
        await until(() => client.ws.readyState !== WebSocket.CONNECTING);
        client.ws.send(JSON.stringify({type: 'input', data}));
    }

    function text({pieces}) {
        return pieces.map(v => v.data).join('');
    }

    async function until(fn) {
        while (!fn()) {
            await new Promise(v => setTimeout(v, 10));
        }
    }
});

function restore_env(values)
{
    for (const [name, value] of Object.entries(values)) {
        if (value === undefined) {
            delete process.env[name];
        }
        else {
            process.env[name] = value;
        }
    }
}
