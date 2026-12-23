const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const assert = require('assert');
const test_server = require('../test_server');

const NOT_FOUND = [404, 'Not Found'];
const UNKNOWN = [500, 'Something went wrong on the server: its log says what'];

describe('express_error_handler', function () {
    let app;
    let error;
    let lines;

    beforeEach(async function () {
        lines = [];
        app = await test_server([{
            prepend: [keep_log],
            routes: [
                {req: 'GET /fail', fn: () => Promise.reject(error)},
                {req: 'PUT /fail', fn: () => Promise.reject(error)},
                {req: 'GET /file', fn: fail_with_file_headers},
                {req: 'GET /half', fn: fail_half_way},
            ],
        }]);
    });

    afterEach(() => app.close());

    // What went wrong; what is told to a request that reads; to one that writes, when that is another thing.
    const items = [
        [{code: 'ENOENT'}, NOT_FOUND],
        [{status: 404, message: 'no such note'}, NOT_FOUND],
        [{code: 'ENOTDIR'}, NOT_FOUND, [409, 'One of the folders in the path is a file']],
        [{code: 'EISDIR'}, NOT_FOUND, [409, 'A directory exists at the requested path']],
        [{code: 'ENAMETOOLONG'}, NOT_FOUND, [400, 'The name is too long: 255 bytes at most']],
        [{code: 'EEXIST'}, [409, 'One of the folders in the path is a file']],
        [{code: 'ENOSPC'}, [507, 'No room left on the disk of the server']],
        [{code: 'EDQUOT'}, [507, 'No room left on the disk of the server']],
        [{code: 'EACCES'}, [500, 'The server has no permission for this in its data folder']],
        [{code: 'EPERM'}, [500, 'The server has no permission for this in its data folder']],
        [{code: 'EROFS'}, [500, 'The server has no permission for this in its data folder']],
        [{status: 413, type: 'entity.too.large', message: 'request entity too large'}, [413, 'The text is too long: attach it as a file']],
        [{status: 400, message: 'Unexpected token'}, [400, 'Unexpected token']],
        [{code: 'EIO', message: '/home/someone/data'}, UNKNOWN],
        [{status: 503, message: '/home/someone/data'}, UNKNOWN],
        [new TypeError('x is not a function'), UNKNOWN],
        [new UserFriendlyError('Not like that'), [400, 'Not like that']],
        [Object.assign(new UserFriendlyError('Too much'), {status: 413}), [413, 'Too much']],
    ];
    for (const [value, for_reading, for_writing = for_reading] of items) {
        it(`${value.code || value.message} → ${for_reading.join(' ')}`, async function () {
            error = (value instanceof Error) ? value : Object.assign(new Error('failed'), value);
            assert.deepEqual(await read_refusal('GET', '/fail'), for_reading);
            assert.equal((await fetch(`${app.base_url}/fail`, {method: 'HEAD'})).status, for_reading[0]);
            assert.deepEqual(await read_refusal('PUT', '/fail'), for_writing);
        });
    }

    it('writes into the log what it does not tell, but not every wrong address', async function () {
        error = new TypeError('x is not a function');
        await read_refusal('GET', '/fail?a=1');
        assert.equal(lines.length, 1);
        assert.match(lines[0], /^\[error_handler\] status=500 url="\/fail\?a=1" stack="TypeError: x is not a function\\n +at .+"$/);

        error = Object.assign(new Error('failed'), {code: 'ENOENT'});
        await read_refusal('GET', '/fail');
        assert.equal(lines.length, 1);
    });

    it('takes back what was said of the file, and keeps what belongs to the refusal', async function () {
        error = Object.assign(new Error('Range Not Satisfiable'), {status: 416, headers: {'Content-Range': 'bytes */5'}});
        const {status, headers} = await fetch(`${app.base_url}/file`);
        const names = ['cache-control', 'content-disposition', 'last-modified', 'content-range', 'content-security-policy'];
        assert.deepStrictEqual([status, ...names.map(v => headers.get(v))], [416, null, null, null, 'bytes */5', 'sandbox']);
        assert.notEqual(headers.get('etag'), '"of the file"');
    });

    it('breaks off an answer that has begun: a half is not taken for the whole', async function () {
        const response = await fetch(`${app.base_url}/half`);
        assert.equal(response.status, 200);
        await assert.rejects(response.text());
        assert.equal(lines.length, 1);
    });

    function keep_log(req, res, next) {
        req.log = function (v) {
            lines.push(v);
        };
        next();
    }

    function fail_with_file_headers(req, res) {
        res.set({
            'Cache-Control': 'public, max-age=60',
            'Content-Disposition': 'attachment',
            'Content-Security-Policy': 'sandbox',
            'ETag': '"of the file"',
            'Last-Modified': new Date(0).toUTCString(),
        });
        throw error;
    }

    async function fail_half_way(req, res) {
        await new Promise(v => res.write('one half', v));
        throw new Error('The disk is gone');
    }

    // A page that is not there is told as plain text, for the address may be a crafted one.
    async function read_refusal(method, url) {
        const response = await fetch(`${app.base_url}${url}`, {method});
        if (response.status === 404) {
            assert.match(response.headers.get('content-type'), /^text\/plain;/);
            return [404, await response.text()];
        }
        const {error: message, ...rest} = await response.json();
        assert.deepEqual(rest, {});
        return [response.status, message];
    }
});
