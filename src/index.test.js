const assert = require('assert');
const child_process = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const NOTE_UID = '20260718_120000';

// The whole server, run from a copy of src/ so that its data/ is an empty one.
describe('server', function () {
    this.timeout(60000);
    let root;
    let proc;
    let closed;
    let base_url;

    before(async function () {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-server-'));
        await fs.cp(__dirname, path.join(root, 'src'), {recursive: true});
        await fs.symlink(path.resolve(__dirname, '..', 'node_modules'), path.join(root, 'node_modules'));
        await fs.mkdir(path.join(root, 'data', 'notes', NOTE_UID), {recursive: true});
        await fs.writeFile(path.join(root, 'data', 'notes', NOTE_UID, 'README.md'), 'Test note\n');

        proc = child_process.spawn(process.execPath, ['src/index.js'], {
            cwd: root,
            env: {...process.env, PORT: '0', LISTEN: '127.0.0.1'},
            stdio: ['ignore', 'pipe', 'ignore'],
        });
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

    it('goes on when its log can not be written', async function () {
        const logs_dir = path.join(root, 'data', 'logs');
        await fs.rename(logs_dir, `${logs_dir}-moved`);

        for (let i = 0; i < 3; ++i) {
            assert.equal((await fetch(`${base_url}/api/v1/notes`)).status, 200);
        }
    });
});
