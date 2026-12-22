const assert = require('assert');
const fs = require('fs/promises');
const http = require('http');
const jobs_routes = require('./jobs');
const net = require('net');
const path = require('path');
const test_server = require('../helpers/test_server');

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
        for (const note_uid of ['20260718_120001', `../notes/${NOTE_UID}`, '']) {
            assert.equal((await start_job(note_uid)).status, 404, note_uid);
        }

        const response = await start_job(NOTE_UID);
        assert.equal(response.status, 201);
        const {uid} = await response.json();

        // Its folder comes here when it is over.
        const finished_root = path.join(app.user_dir, 'jobs', 'finished');
        while (!(await fs.readdir(finished_root)).includes(uid)) {
            await new Promise(v => setTimeout(v, 50));
        }
        const [job] = (await (await app.send_json('GET', '/api/v1/jobs')).json()).items;
        assert.deepEqual([job.uid, job.note_uid, job.status], [uid, NOTE_UID, 'finished']);
    });

    function start_job(note_uid) {
        return app.send_json('POST', '/api/v1/jobs/youtube-thumbnails', {note_uid});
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
