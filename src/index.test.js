const assert = require('assert');
const child_process = require('child_process');
const fs = require('fs/promises');
const http = require('http');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const {setTimeout: pause} = require('timers/promises');

const NOTE_UID = '20260718_120000';
const PICTURES_UID = '20260722_120000';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>';
const MOVING_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAFoAAAA8AQMAAADcyz8GAAAACGFjVEwAAAABAAAAALQt6aAAAAADUExURTNmzCAiJKkAAAAJcEhZcwAAA+gAAAPoAbV7UmsAAAAQSURBVCjPY2AYBaNgFIAAAAMMAAE5pkKuAAAAAElFTkSuQmCC'; // 90×60

// The whole server, run from a copy of src/ so that its data/ is an empty one. The copy lies in a
// folder with a dot in front, for an app may well lie in one.
describe('server', function () {
    this.timeout(60000);
    let root;
    let proc;
    let closed;
    let base_url;
    let stderr = '';

    before(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), '.notes-server-'));
        await fs.cp(__dirname, path.join(root, 'src'), {recursive: true});
        await fs.symlink(path.resolve(__dirname, '..', 'node_modules'), path.join(root, 'node_modules'));
        await fs.mkdir(path.join(root, 'data', 'notes', NOTE_UID), {recursive: true});
        await fs.writeFile(path.join(root, 'data', 'notes', NOTE_UID, 'README.md'), 'Test note\n');
        await fs.mkdir(path.join(root, 'data', 'temp-uploads'));
        for (const [name, age_in_hours] of [['left', 25], ['young', 1]]) {
            const file = path.join(root, 'data', 'temp-uploads', name);
            const time = new Date(Date.now() - age_in_hours*3600*1000);
            await fs.writeFile(file, 'x');
            await fs.utimes(file, time, time);
        }

        proc = child_process.spawn(process.execPath, ['src/index.js'], {
            cwd: root,
            env: {...process.env, PORT: '0', LISTEN: '127.0.0.1'},
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        proc.stderr.on('data', v => stderr += v);
        closed = new Promise(v => proc.once('close', v));
        base_url = await new Promise(function (resolve, reject) {
            let stdout = '';
            proc.once('exit', v => reject(new Error(`The server ended with code ${v}: ${stdout}`)));
            proc.stdout.on('data', function (chunk) {
                stdout += chunk;
                const match = stdout.match(/Listening to (\S+)/);
                if (match) {
                    resolve(`http://${match[1]}`);
                }
            });
        });
    });

    after(async function () {
        proc.kill('SIGKILL');
        await closed;
        await fs.rm(root, {recursive: true, force: true});
    });

    it('removes what an upload left a day ago, before anybody asks for it', async function () {
        const dir = path.join(root, 'data', 'temp-uploads');
        for (let i = 0; i < 100 && (await fs.readdir(dir)).length === 2; ++i) {
            await pause(10);
        }
        assert.deepEqual(await fs.readdir(dir), ['young']);
    });

    it('serves the pages', async function () {
        for (const url of ['/', `/r/${NOTE_UID}`]) {
            const response = await fetch(`${base_url}${url}`);
            assert.equal(response.status, 200);
            assert.match(response.headers.get('content-type'), /^text\/html/);
        }
    });

    it('answers a wrong address with plain text, so a crafted link runs no script', async function () {
        const tag = encodeURIComponent('<img src=x onerror=alert(1)>');
        for (const url of [`/r/${tag}`, `/${tag}`]) {
            const response = await fetch(`${base_url}${url}`);
            assert.equal(response.status, 404, url);
            assert.match(response.headers.get('content-type'), /^text\/plain;/, url);
        }
    });

    it('never opens a file as a page on its own address when a script could run in it', async function () {
        const files_root = path.join(root, 'data', 'notes', NOTE_UID, 'files');
        await fs.mkdir(files_root, {recursive: true});
        for (const name of ['a.html', 'a.svg', 'a.svgz', 'a.xml', 'a.xslt', 'a.rng', 'a.xsd', 'a.xhtml', 'a.mht', '.a.html']) {
            await fs.writeFile(path.join(files_root, name), '<x/>');
            const {headers} = await fetch(`${base_url}/r/${NOTE_UID}/files/${name}`);
            assert.equal(headers.get('content-disposition'), 'attachment', name);
            assert.equal(headers.get('content-security-policy'), "sandbox; default-src 'none'", name);
        }
        await fs.writeFile(path.join(files_root, 'a.svg'), SVG);
        const {headers} = await fetch(`${base_url}/t/64/${NOTE_UID}/files/a.svg`);
        assert.equal(headers.get('content-type'), 'image/svg+xml');
        assert.equal(headers.get('content-disposition'), 'attachment');
        assert.equal(headers.get('content-security-policy'), "sandbox; default-src 'none'");

        for (const name of ['a.txt', 'a.pdf', 'a.docx', 'a.mp4', 'a']) {
            await fs.writeFile(path.join(files_root, name), 'x');
            const {headers} = await fetch(`${base_url}/r/${NOTE_UID}/files/${name}`);
            assert.equal(headers.get('content-disposition'), null, name);
        }
        for (const name of ['.html', 'a.html.meta']) {
            await fs.writeFile(path.join(files_root, name), '<script>alert(1)</script>');
            const {headers} = await fetch(`${base_url}/r/${NOTE_UID}/files/${name}`);
            assert.equal(headers.get('content-type'), 'application/octet-stream', name);
            assert.equal(headers.get('x-content-type-options'), 'nosniff', name);
        }
    });

    it('opens a file with a dot in front of its name, and not the one without it', async function () {
        const files_root = path.join(root, 'data', 'notes', NOTE_UID, 'files');
        const picture = await sharp({create: {width: 80, height: 60, channels: 3, background: 'red'}}).png().toBuffer();
        await fs.mkdir(path.join(files_root, '.config'), {recursive: true});
        await fs.writeFile(path.join(files_root, 'env'), 'without');
        for (const name of ['.env', '.config/a.txt', '...', '.meta', '.x.meta', 'x.meta']) {
            assert.equal((await fetch(`${base_url}/r/${NOTE_UID}/files/${name}`)).status, 404, name);
            await fs.writeFile(path.join(files_root, name), `text of ${name}`);
            assert.equal(await read_ok(`/r/${NOTE_UID}/files/${name}`), `text of ${name}`);
            assert.equal(await read_ok(`/api/v1/notes/${NOTE_UID}/files/${name}`), `text of ${name}`);
            assert.equal(JSON.parse(await read_ok(`/r/${NOTE_UID}/files/${name}.meta`)).source.size, `text of ${name}`.length);
        }
        await fs.writeFile(path.join(files_root, '.a.png'), picture);
        assert.match(await read_ok(`/t/64/${NOTE_UID}/files/.a.png`), /PNG/);
        assert.match(await read_ok(`/t/64/${NOTE_UID}/files/.a.png`), /PNG/); // the one it has kept
        await fs.writeFile(path.join(files_root, '.a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
        assert.match(await read_ok(`/t/64/${NOTE_UID}/files/.a.svg`), /^<svg/);
    });

    it('shows the pictures that browsers show, and a photo the way its camera was held', async function () {
        const files_root = path.join(root, 'data', 'notes', PICTURES_UID, 'files');
        await fs.mkdir(files_root, {recursive: true});
        for (const v of ['avif', 'gif', 'jpeg', 'png', 'tiff', 'webp']) {
            await fs.writeFile(path.join(files_root, `a.${v}`), await make_picture(90, 60).toFormat(v).toBuffer());
        }
        await fs.writeFile(path.join(files_root, 'a.svg'), SVG);
        await fs.writeFile(path.join(files_root, 'held.jpg'), await make_picture(90, 60).jpeg().withMetadata({orientation: 6}).toBuffer());
        await fs.writeFile(path.join(files_root, 'moving.png'), Buffer.from(MOVING_PNG, 'base64'));

        const {files} = JSON.parse(await read_ok(`/api/v1/notes/${PICTURES_UID}`));
        const seen = [];
        for (const {path: name, thumbnail_url, details} of files) {
            if (!thumbnail_url) {
                seen.push(`${name}: a file`);
                continue;
            }
            const {type, body} = await fetch_picture(thumbnail_url.replace('/t/1024/', '/t/45/'));
            const {width, height} = await sharp(body).metadata();
            seen.push(`${name}: ${details.width}×${details.height}, ${type} ${width}×${height}`);
        }
        assert.deepEqual(seen.toSorted(), [
            'a.avif: 90×60, image/webp 45×30',
            'a.gif: 90×60, image/gif 45×30',
            'a.jpeg: 90×60, image/jpeg 45×30',
            'a.png: 90×60, image/png 45×30',
            'a.svg: 90×60, image/svg+xml 90×60',
            'a.tiff: a file',
            'a.webp: 90×60, image/webp 45×30',
            'held.jpg: 60×90, image/jpeg 45×68',
            'moving.png: 90×60, image/png 45×30',
        ]);
    });

    it('shows a picture as it is now, also one that was replaced in its folder', async function () {
        const file = path.join(root, 'data', 'notes', PICTURES_UID, 'files', 'chart.png');
        const address = `/t/64/${PICTURES_UID}/files/chart.png`;
        await fs.mkdir(path.dirname(file), {recursive: true});
        for (const color of ['#ff0000', '#00ff00', '#ff0000']) {
            await fs.writeFile(file, await make_picture(300, 200, color).png().toBuffer());
            const {body} = await fetch_picture(address);
            const {dominant} = await sharp(body).stats();
            assert.equal(dominant.r > dominant.g, color === '#ff0000', color);
        }
        const kept = path.join(root, 'data', 'thumbnails', 'v4', '64', 'notes', PICTURES_UID, 'files', 'chart.png');
        const names = await fs.readdir(kept);
        assert.equal(names.length, 1);

        const {ino} = await fs.stat(path.join(kept, names[0]));
        await fetch_picture(address);
        assert.equal((await fs.stat(path.join(kept, names[0]))).ino, ino); // not made again
    });

    it('gives a picture that has changed another address, for the pages that are open', async function () {
        const addresses = new Set();
        for (const color of ['#ff0000', '#00ff00']) {
            const form = new FormData();
            form.append('file', new Blob([await make_picture(30, 20, color).png().toBuffer()]), 'a.png');
            const response = await fetch(`${base_url}/api/v1/notes/${NOTE_UID}/files/changing.png`, {method: 'PUT', body: form});
            addresses.add((await response.json()).thumbnail_url);
            await pause(5);
        }
        assert.equal(addresses.size, 2);
    });

    it('sends the picture itself when no thumbnail can be made', async function () {
        const files_root = path.join(root, 'data', 'notes', PICTURES_UID, 'files');
        const png = await make_picture(300, 200).png().toBuffer();
        await fs.mkdir(files_root, {recursive: true});
        await fs.writeFile(path.join(files_root, 'a.png'), png);
        // Where the thumbnails would go there is a file, which is as good as a full disk.
        await fs.mkdir(path.join(root, 'data', 'thumbnails', 'v4'), {recursive: true});
        await fs.writeFile(path.join(root, 'data', 'thumbnails', 'v4', '77'), '');
        const {type, body} = await fetch_picture(`/t/77/${PICTURES_UID}/files/a.png`);
        assert.equal(type, 'image/png');
        assert.ok(png.equals(body));
    });

    it('has no thumbnail of a file that is no picture, and says so', async function () {
        const files_root = path.join(root, 'data', 'notes', PICTURES_UID, 'files');
        await fs.mkdir(files_root, {recursive: true});
        await fs.writeFile(path.join(files_root, 'damaged.png'), (await make_picture(300, 200).png().toBuffer()).subarray(0, 40));
        await fs.writeFile(path.join(files_root, 'a.txt'), 'abc');
        for (const name of ['damaged.png', 'a.txt']) {
            const response = await fetch(`${base_url}/t/64/${PICTURES_UID}/files/${name}`);
            assert.deepEqual([response.status, await response.text()], [400, 'Not an image'], name);
        }
    });

    it('sends nothing of a hidden folder among the notes', async function () {
        const dir = path.join(root, 'data', 'notes', '.git');
        await fs.mkdir(dir);
        await fs.writeFile(path.join(dir, 'config'), 'secret');
        for (const address of ['/r/.git', '/r/.git/', '/r/.git/config', '/r//.git/config', '/r/.git/config.meta', '/api/v1/notes/.git', '/t/64/.git/config']) {
            assert.equal((await fetch(`${base_url}${address}`)).status, 404, address);
        }
    });

    it('goes no way out of a note, and takes two slashes for one', async function () {
        await fs.writeFile(path.join(root, 'data', 'secret.txt'), 'secret');
        for (const way of ['..', '%2e%2e', '../..', '..%2f..', '..%5c..', '%00']) {
            for (const address of [`/r/${NOTE_UID}/${way}/secret.txt`, `/r/${NOTE_UID}/${way}/secret.txt.meta`, `/t/64/${NOTE_UID}/${way}/secret.txt`]) {
                assert.equal(await read_status(address), 400, address);
            }
        }
        for (const address of ['/r/', '/r//', '/r/../secret.txt', '/r/%2e%2e/secret.txt', '/r/..%2fsecret.txt', '/r/../secret.txt.meta', '/t/64/../secret.txt', '/r/.meta']) {
            assert.equal(await read_status(address), 404, address);
        }
        assert.equal(await read_status('/r/%00/secret.txt'), 400);
        assert.equal(await read_ok(`/r//${NOTE_UID}//README.md`), 'Test note\n');
    });

    it('keeps the notes of each user apart', async function () {
        const as_alice = {headers: {'X-Auth-User': 'alice_1'}};
        const alice_uid = '20260718_130000';
        await fs.mkdir(path.join(root, 'data', 'users', 'alice_1', 'notes', alice_uid), {recursive: true});
        await fs.writeFile(path.join(root, 'data', 'users', 'alice_1', 'notes', alice_uid, 'README.md'), 'Of Alice');
        for (const address of [`/r/${alice_uid}/README.md`, `/api/v1/notes/${alice_uid}`]) {
            assert.match(await (await fetch(`${base_url}${address}`, as_alice)).text(), /Of Alice/, address);
            assert.equal((await fetch(`${base_url}${address}`)).status, 404, address);
        }
        for (const address of [`/r/${NOTE_UID}/README.md`, `/api/v1/notes/${NOTE_UID}`]) {
            assert.equal((await fetch(`${base_url}${address}`, as_alice)).status, 404, address);
        }
    });

    it('finds a note and its files by its uid when its folder has a name', async function () {
        const notes_root = path.join(root, 'data', 'notes');
        const picture = await sharp({create: {width: 80, height: 60, channels: 3, background: 'red'}}).png().toBuffer();
        for (const [uid, name] of [['20260719_120000', 'garden plan'], ['20260720_120000', '50% off #1 what?']]) {
            const files_root = path.join(notes_root, `${uid}-${name}`, 'files');
            await fs.mkdir(files_root, {recursive: true});
            await fs.writeFile(path.join(files_root, '..', 'README.md'), `text of ${name}`);
            await fs.writeFile(path.join(files_root, 'a.png'), picture);
            for (const v of [uid, encodeURIComponent(`${uid}-${name}`)]) {
                assert.match(await read_ok(`/r/${v}`), /^<!DOCTYPE html>/);
                assert.match(await read_ok(`/r/${v}/`), /^<!DOCTYPE html>/);
                assert.equal(await read_ok(`/r/${v}/README.md`), `text of ${name}`);
                assert.equal(JSON.parse(await read_ok(`/r/${v}/files/a.png.meta`)).image.width, 80);
                assert.match(await read_ok(`/t/64/${v}/files/a.png`), /PNG/);
            }
        }
        for (const v of ['20260719_12000', '20260719_120000-garden', '20260719']) {
            for (const address of [`/r/${v}`, `/r/${v}/README.md`, `/r/${v}/files/a.png.meta`, `/t/64/${v}/files/a.png`]) {
                assert.equal((await fetch(`${base_url}${address}`)).status, 404, address);
            }
        }
    });

    it('says in plain text that a uid leads to several notes', async function () {
        for (const name of ['garden', 'house']) {
            await fs.mkdir(path.join(root, 'data', 'notes', `20260721_120000-${name}`));
        }
        const response = await fetch(`${base_url}/r/20260721_120000`);
        assert.equal(response.status, 400);
        assert.match(response.headers.get('content-type'), /^text\/plain;/);
        assert.equal(await response.text(), 'Several notes have the uid 20260721_120000: 20260721_120000-garden, 20260721_120000-house');
    });

    it('takes the longest text of a note, whichever way it is written', async function () {
        const text = 'a'.repeat(1024*1024);
        const response = await fetch(`${base_url}/api/v1/notes`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: `{"body": "${text.replaceAll('a', '\\u0061')}"}`, // six bytes for each letter
        });
        assert.equal(response.status, 201);
        const {uid} = await response.json();
        assert.equal(await read_ok(`/r/${uid}/README.md`), `${text}\n`);
    });

    it('gives the reason when it refuses', async function () {
        const files_root = path.join(root, 'data', 'notes', NOTE_UID, 'files');
        await fs.writeFile(path.join(files_root, 'a.txt'), 'four');
        const text = {method: 'PATCH', headers: {'Content-Type': 'application/json'}};
        const items = [
            [`/api/v1/notes/${NOTE_UID}`, {...text, body: `{"body": "${'a'.repeat(8*1024*1024)}"}`}, 413, 'The text is too long: attach it as a file'],
            [`/api/v1/notes/${NOTE_UID}`, {...text, body: `{"body": "${'a'.repeat(1024*1024 + 1)}"}`}, 413, 'The text is longer than 1 MB: attach it as a file'],
            [`/api/v1/notes/${NOTE_UID}`, {...text, body: '{"body": '}, 400, 'Unexpected end of JSON input'],
            [`/r/${NOTE_UID}/files/a.txt`, {headers: {Range: 'bytes=9-'}}, 416, 'Range Not Satisfiable'],
            ['/api/v1/notes', {headers: {'X-Auth-User': 'a.b'}}, 400, 'A user name has only letters, digits, "_" and "-": X-Auth-User is "a.b"'],
        ];
        for (const [url, options, status, error] of items) {
            const response = await fetch(`${base_url}${url}`, options);
            assert.deepEqual([response.status, await response.json()], [status, {error}], url);
        }
        const {headers} = await fetch(`${base_url}/r/${NOTE_UID}/files/a.txt`, {headers: {Range: 'bytes=9-'}});
        assert.equal(headers.get('content-range'), 'bytes */4');
    });

    it('does not offer to download a file that is not there', async function () {
        for (const name of ['none.html', 'none.svg', 'none.txt', 'a.txt/none.svg', `${'a'.repeat(300)}.svg`]) {
            const response = await fetch(`${base_url}/r/${NOTE_UID}/files/${name}`);
            assert.deepStrictEqual([response.status, response.headers.get('content-disposition')], [404, null], name);
            assert.match(response.headers.get('content-type'), /^text\/plain;/, name);
        }
    });

    it('says nothing on its screen of a reader who leaves in the middle of a film', async function () {
        const stderr_before = stderr;
        const url = `/r/${NOTE_UID}/files/film.mp4`;
        await fs.writeFile(path.join(root, 'data', url.replace('/r/', '/notes/')), Buffer.alloc(16*1024*1024));
        const {body} = await fetch(`${base_url}${url}`);
        const reader = body.getReader();
        await reader.read();
        await reader.cancel();

        const [log_name] = await fs.readdir(path.join(root, 'data', 'logs'));
        let log = '';
        for (let i = 0; i < 100 && !/\[res_close\]/.test(log); ++i) {
            await pause(10);
            const lines = await fs.readFile(path.join(root, 'data', 'logs', log_name), 'utf8');
            log = lines.slice(lines.indexOf(url));
        }
        assert.match(log, /\[res_close\] 200/);
        assert.doesNotMatch(log, /\[error_handler\]/);
        assert.equal(stderr, stderr_before);
    });

    it('goes on when its log can not be written', async function () {
        const logs_dir = path.join(root, 'data', 'logs');
        await fs.rename(logs_dir, `${logs_dir}-moved`);

        for (let i = 0; i < 3; ++i) {
            assert.equal((await fetch(`${base_url}/api/v1/notes`)).status, 200);
        }
    });

    it('ends by itself when it is asked to', async function () {
        proc.kill('SIGTERM');
        assert.equal(await closed, 0);
    });

    async function read_ok(address) {
        const response = await fetch(`${base_url}${address}`);
        assert.equal(response.status, 200, address);
        return response.text();
    }

    async function fetch_picture(address) {
        const response = await fetch(`${base_url}${address}`);
        assert.equal(response.status, 200, address);
        return {type: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer())};
    }

    // With the address as it is: `fetch` makes `a/../b` a `b` before it asks.
    function read_status(address) {
        const {hostname, port} = new URL(base_url);
        return new Promise(function (resolve, reject) {
            http.get({hostname, port, path: address}, v => resolve(v.resume().statusCode)).on('error', reject);
        });
    }
});

function make_picture(width, height, background = '#3366cc')
{
    return sharp({create: {width, height, channels: 3, background}});
}
