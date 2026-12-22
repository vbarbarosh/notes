const assert = require('assert');
const fs = require('fs/promises');
const path = require('path');
const test_server = require('../helpers/test_server');

const NOTE_UID = '20260718_120000';

describe('jobs routes', function () {
    this.timeout(30000);
    let app;

    beforeEach(async function () {
        app = await test_server(require('./jobs'));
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
