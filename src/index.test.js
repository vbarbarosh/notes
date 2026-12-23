const assert = require('assert');
const child_process = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const {setTimeout: pause} = require('timers/promises');

const NOTE_UID = '20260718_120000';

// The whole server, run from a copy of src/ so that its data/ is an empty one.
describe('server', function () {
    this.timeout(60000);
    let root;
    let proc;
    let closed;
    let base_url;
    let stderr = '';

    before(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-server-'));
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
        for (const name of ['a.html', 'a.svg', 'a.svgz', 'a.xml', 'a.xslt', 'a.rng', 'a.xsd', 'a.xhtml', 'a.mht']) {
            await fs.writeFile(path.join(files_root, name), '<x/>');
            const {headers} = await fetch(`${base_url}/r/${NOTE_UID}/files/${name}`);
            assert.equal(headers.get('content-disposition'), 'attachment', name);
            assert.equal(headers.get('content-security-policy'), "sandbox; default-src 'none'", name);
        }
        for (const name of ['a.txt', 'a.pdf', 'a.docx', 'a.mp4', 'a']) {
            await fs.writeFile(path.join(files_root, name), 'x');
            const {headers} = await fetch(`${base_url}/r/${NOTE_UID}/files/${name}`);
            assert.equal(headers.get('content-disposition'), null, name);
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
});
