const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const assert = require('assert');
const express_upload = require('./express_upload');
const fs = require('fs');
const path = require('path');
const test_server = require('../test_server');

describe('express_upload', function () {
    let app;

    beforeEach(async function () {
        app = await test_server([
            {req: 'POST /move', fn: express_upload({field: 'file', max_mb: 1}, move_file)},
            {req: 'POST /leave', fn: express_upload({field: 'file', max_mb: 1}, (req, res) => res.json({name: req.file?.originalname}))},
            {req: 'POST /fail', fn: express_upload({field: 'file', max_mb: 1}, () => Promise.reject(new UserFriendlyError('refused')))},
        ]);
    });

    afterEach(() => app.close());

    it('gives the file to the handler, and removes what it leaves', async function () {
        assert.equal(await send('/move', [['file', 'a.txt', 'text']]), '{}');
        assert.equal(await send('/leave', [['file', 'docs/тест.txt', 'text']]), '{"name":"docs/тест.txt"}');
        assert.equal(await send('/fail', [['file', 'a.txt', 'text']]), '{"error":"refused"}');
        assert.equal(await send('/leave', []), '{}');
        assert.deepEqual(await app.read_temp_uploads(), []);
        assert.equal(await fs.promises.readFile(path.join(app.user_dir, 'moved'), 'utf8'), 'text');
    });

    it('says why it takes no file, and keeps none', async function () {
        const large = Buffer.alloc(1024*1024 + 1);
        assert.equal(await send('/leave', [['file', 'a.txt', 'a'], ['file', 'b.txt', 'b']]), '{"error":"A request takes one file"}');
        assert.equal(await send('/leave', [['photo', 'a.txt', 'a']]), '{"error":"Send the file in the field \\"file\\""}');
        assert.equal(await send('/leave', [['file', 'a.txt', large]]), '{"error":"The file is larger than 1 MB"}');
        assert.equal(await send('/leave', [['file', 'a.txt', large.subarray(1)]]), '{"name":"a.txt"}');
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    it('tells a file that is too large from a form that is broken', async function () {
        const large = new FormData();
        large.append('file', new Blob([Buffer.alloc(1024*1024 + 1)]), 'a.txt');
        const head = '--x\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\ntext';
        const items = [
            [{body: large}, 413, 'The file is larger than 1 MB'],
            [{body: head, headers: {'Content-Type': 'multipart/form-data; boundary=x'}}, 400, 'Unexpected end of form'],
            [{body: head, headers: {'Content-Type': 'multipart/form-data'}}, 400, 'Multipart: Boundary not found'],
        ];
        for (const [options, status, error] of items) {
            const response = await fetch(`${app.base_url}/leave`, {method: 'POST', ...options});
            assert.deepEqual([response.status, await response.json()], [status, {error}]);
        }
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    it('keeps no part of a file that the disk has no room for', async function () {
        const {write, writev} = fs;
        Object.assign(fs, {write: refuse_to_write, writev: refuse_to_write});
        try {
            assert.equal(await send('/move', [['file', 'a.txt', 'text']]), '{"error":"No room left on the disk of the server"}');
        }
        finally {
            Object.assign(fs, {write, writev});
        }
        assert.deepEqual(await app.read_temp_uploads(), []);
    });

    function refuse_to_write(...args) {
        args.at(-1)(Object.assign(new Error('no space left on device'), {code: 'ENOSPC', syscall: 'write'}));
    }

    async function move_file(req, res) {
        await fs.promises.rename(req.file.path, path.join(req.user_dir, 'moved'));
        res.json({});
    }

    async function send(url, files) {
        const body = new FormData();
        for (const [field, name, contents] of files) {
            body.append(field, new Blob([contents]), name);
        }
        const response = await fetch(`${app.base_url}${url}`, {method: 'POST', body});
        return response.text();
    }
});
