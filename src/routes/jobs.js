const Promise = require('bluebird');
const cache_api_notes_invalidate = require('../helpers/cache_api_notes_invalidate');
const child_process = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const fs_exists = require('@vbarbarosh/node-helpers/src/fs_exists');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_path_resolve = require('@vbarbarosh/node-helpers/src/fs_path_resolve');
const fs_read_utf8 = require('@vbarbarosh/node-helpers/src/fs_read_utf8');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');
const fs_rename = require('@vbarbarosh/node-helpers/src/fs_rename');
const fs_write = require('@vbarbarosh/node-helpers/src/fs_write');
const fs_write_json = require('@vbarbarosh/node-helpers/src/fs_write_json');
const make = require('@vbarbarosh/type-helpers');
const node_pty = require('node-pty');
const path = require('path');
const resolve_note_root_name = require('../helpers/resolve_note_root_name');
const {WebSocketServer, WebSocket} = require('ws');

const TERMINAL_SCROLLBACK_MAX = 256*1024;
// A proxy cuts a connection on which nothing goes for a while, often for a minute, and
// the page takes one on which nothing comes for dead.
const TERMINAL_HEARTBEAT_MS = 25000;

// Cap concurrent live shells per user so a caller can not exhaust container
// memory/PIDs by opening terminals without bound.
const MAX_TERMINALS_PER_USER = Math.max(1, Number(process.env.MAX_TERMINALS_PER_USER) || 5);

const jobs_events = new Map();
const terminal_sessions = new Map();
let shutdown_hooks_bound = false;

const routes = [
    {req: 'GET /api/v1/jobs', fn: jobs_list},
    {req: 'GET /api/v1/jobs/events', fn: jobs_events_stream},
    {req: 'POST /api/v1/jobs/:job_name', fn: jobs_create},
    {req: 'POST /api/v1/jobs/:job_uid/confirm', fn: jobs_confirm},
];

// GET /api/v1/jobs?status=xxx&bucket=xxx&job_name=xxx&note_uid=xxx&limit=xxx&offset=xxx
async function jobs_list(req, res)
{
    await ensure_jobs_dirs(req);
    await recover_active_jobs(req);

    const items = [];

    await Promise.each(['active', 'finished', 'failed'], async function (bucket) {
        const bucket_root = jobs_bucket_root(req, bucket);
        if (!await fs_exists(bucket_root)) {
            return;
        }

        const names = await fs_readdir(bucket_root);
        await Promise.each(names, async function (name) {
            const status_file = fs_path_resolve(bucket_root, name, 'status.json');
            if (!await fs_exists(status_file)) {
                return;
            }

            try {
                const job = JSON.parse(await fs_read_utf8(status_file));
                if (job.user_uid && job.user_uid !== req.user_uid) {
                    return;
                }
                items.push({...job, bucket});
            }
            catch {
                items.push({
                    uid: name,
                    bucket,
                    status: 'failed',
                    user_friendly_status: 'Invalid status.json',
                });
            }
        });
    });

    items.sort((a, b) => fcmp_strings_ascii(b.created_at || b.uid, a.created_at || a.uid));
    res.send({
        ...list_response(filter_jobs(items, req.query), req.query),
        terminals: terminals_enabled() && !!req.user_uid,
    });
}

function filter_jobs(items, query)
{
    const filters = {};

    const status = make(query.status, {type: 'str'});
    if (status) {
        filters.status = status;
        items = items.filter(v => v.status === status);
    }

    const bucket = make(query.bucket, {type: 'str'});
    if (bucket) {
        filters.bucket = bucket;
        items = items.filter(v => v.bucket === bucket);
    }

    const job_name = make(query.job_name, {type: 'str'});
    if (job_name) {
        filters.job_name = job_name;
        items = items.filter(v => v.job_name === job_name);
    }

    const note_uid = make(query.note_uid, {type: 'str'});
    if (note_uid) {
        filters.note_uid = note_uid;
        items = items.filter(v => (v.note_uid || '').startsWith(note_uid));
    }

    return {items, filters};
}

function list_response({items, filters}, query)
{
    const limit = make(query.limit, {type: 'int', min: 0, default: 0});
    const offset = make(query.offset, {type: 'int', min: 0, default: 0});
    return {
        items: items.slice(offset, limit ? offset + limit : items.length),
        limit,
        offset,
        filters,
    };
}

// GET /api/v1/jobs/events
async function jobs_events_stream(req, res)
{
    bind_shutdown_hooks();
    await ensure_jobs_dirs(req);
    await recover_active_jobs(req);
    // Gone meanwhile, as with a tab seen for a moment: nothing would ever take it away.
    if (res.destroyed) {
        return;
    }

    const user_key = jobs_event_user_key(req.user_uid);
    const clients = jobs_events.get(user_key) || new Set();
    jobs_events.set(user_key, clients);

    res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.write('retry: 2500\n\n');
    res.write('event: jobs_connected\ndata: {}\n\n');

    clients.add(res);
    const heartbeat = setInterval(function () {
        res.write(': heartbeat\n\n');
    }, 25000);

    req.on('close', function () {
        clearInterval(heartbeat);
        clients.delete(res);
        if (clients.size === 0) {
            jobs_events.delete(user_key);
        }
    });
}

// POST /api/v1/jobs/:job_name body={note_uid}
async function jobs_create(req, res)
{
    const job_name = req.params.job_name;
    const note_uid = make(req.body?.note_uid, {type: 'str'});

    if (!is_safe_job_name(job_name)) {
        res.status(400).send('Invalid job name');
        return;
    }
    if (!note_uid) {
        res.status(400).json({error: 'note_uid is required'});
        return;
    }

    const note_root_name = await resolve_note_root_name(req.user_dir, note_uid);
    const note_root = fs_path_resolve(req.user_dir, 'notes', note_root_name);

    if (job_name === 'terminal') {
        await jobs_create_terminal(req, res, note_root_name, note_root);
        return;
    }

    const run_file = fs_path_resolve(__dirname, '..', 'jobs', job_name, 'bin', 'run');

    if (!await fs_exists(run_file)) {
        res.status(404).send('Job not found');
        return;
    }

    await ensure_jobs_dirs(req);

    const uid = await create_job_root(req, job_name);
    const job_root = fs_path_resolve(jobs_bucket_root(req, 'active'), uid);
    const now = new Date().toJSON();
    const status = {
        pid: null,
        uid,
        user_uid: req.user_uid,
        note_uid: note_root_name,
        job_name,
        status: 'queued',
        user_friendly_status: 'Queued',
        created_at: now,
        started_at: null,
        finished_at: null,
    };

    await fs_mkdirp(fs_path_resolve(job_root, 'tmp'));
    await write_job_status(job_root, status);
    spawn_job_process({job_root, run_file, note_root, status});
    emit_jobs_changed(req.user_uid);

    res.status(201).send(status);
}

// POST /api/v1/jobs/:job_uid/confirm
async function jobs_confirm(req, res)
{
    const job_uid = req.params.job_uid;
    if (!is_safe_job_uid(job_uid)) {
        res.status(400).send('Invalid job uid');
        return;
    }

    await ensure_jobs_dirs(req);

    for (const bucket of ['finished', 'failed']) {
        const source = fs_path_resolve(jobs_bucket_root(req, bucket), job_uid);
        if (!await fs_exists(source)) {
            continue;
        }

        const status = await read_job_status(source);
        if (status.user_uid && status.user_uid !== req.user_uid) {
            res.status(404).send('Job not found');
            return;
        }

        const target = fs_path_resolve(jobs_bucket_root(req, 'confirmed'), job_uid);
        await fs_rename(source, target);
        emit_jobs_changed(req.user_uid);
        res.send({...status, bucket: 'confirmed'});
        return;
    }

    res.status(404).send('Job not found');
}

async function recover_active_jobs(req)
{
    const active_root = jobs_bucket_root(req, 'active');
    if (!await fs_exists(active_root)) {
        return;
    }

    const names = await fs_readdir(active_root);
    await Promise.each(names, async function (name) {
        const job_root = fs_path_resolve(active_root, name);
        const status_file = fs_path_resolve(job_root, 'status.json');
        if (!await fs_exists(status_file)) {
            return;
        }

        let status;
        try {
            status = await read_job_status(job_root);
        }
        catch (error) {
            status = {
                uid: name,
                status: 'failed',
                user_friendly_status: 'Invalid status.json',
                finished_at: new Date().toJSON(),
            };
            await finish_job(job_root, status, error);
            return;
        }

        if (status.status === 'finished' || status.status === 'failed') {
            await finish_job(job_root, status, null);
            return;
        }

        if (status.job_kind === 'terminal' && !terminal_sessions.has(session_key(status.user_uid, status.uid))) {
            await finish_job(job_root, {
                ...status,
                status: 'failed',
                user_friendly_status: 'Terminal session lost',
                finished_at: status.finished_at || new Date().toJSON(),
            }, new Error('Terminal PTY session is no longer available'));
            return;
        }

        if (status.pid && !pid_exists(status.pid)) {
            const checked_at = Date.now();
            const touched_at = Date.parse(status.started_at || status.created_at || '') || checked_at;
            if (checked_at - touched_at < 5000) {
                return;
            }

            const inferred_finished = await fs_exists(fs_path_resolve(job_root, 'output.json')) && !await fs_exists(fs_path_resolve(job_root, 'error.txt'));
            await finish_job(job_root, {
                ...status,
                status: inferred_finished ? 'finished' : 'failed',
                user_friendly_status: inferred_finished ? 'Finished' : 'Process exited',
                finished_at: status.finished_at || new Date().toJSON(),
            }, inferred_finished ? null : new Error(`Job process ${status.pid} is no longer running`));
        }
    });
}

function spawn_job_process({job_root, run_file, note_root, status})
{
    const stdout_file = fs.openSync(fs_path_resolve(job_root, 'stdout.log'), 'a');
    const stderr_file = fs.openSync(fs_path_resolve(job_root, 'stderr.log'), 'a');
    let failed_to_start = false;
    let files_closed = false;
    const status_watcher = watch_job_status(job_root, status.user_uid);
    const proc = child_process.spawn(process.execPath, [run_file, note_root], {
        cwd: job_root,
        detached: false,
        stdio: ['ignore', stdout_file, stderr_file],
    });

    function close_files() {
        if (files_closed) {
            return;
        }
        files_closed = true;
        status_watcher.close();
        fs.closeSync(stdout_file);
        fs.closeSync(stderr_file);
    }

    proc.once('spawn', function () {
        const running_status = {
            ...status,
            pid: proc.pid,
            status: 'running',
            user_friendly_status: 'Running',
            started_at: new Date().toJSON(),
        };
        write_job_status(job_root, running_status)
            .then(() => emit_jobs_changed(running_status.user_uid))
            .catch(console.error);
    });

    proc.once('error', function (error) {
        failed_to_start = true;
        close_files();
        finish_job(job_root, {
            ...status,
            status: 'failed',
            user_friendly_status: 'Failed to start',
            finished_at: new Date().toJSON(),
        }, error).catch(console.error);
    });

    proc.once('close', function (code, signal) {
        close_files();
        if (failed_to_start) {
            return;
        }
        fs.promises.writeFile(fs_path_resolve(job_root, 'close.log'), JSON.stringify({
            code,
            signal,
            closed_at: new Date().toJSON(),
        }, null, 4)).catch(console.error);
        finish_job_process(job_root, code, signal).catch(console.error);
    });
}

// The terminal job hands the caller an interactive shell inside the container,
// with the notes of every user in its reach: it is off until it is turned on.
// Even then it needs an authenticated request (one with X-Auth-User), so an app
// reachable without the authwall proxy can not spawn an anonymous shell.
function terminals_enabled()
{
    return ['true', '1'].includes(String(process.env.NOTES_TERMINALS || '').trim().toLowerCase());
}

// Terminal jobs deviate from the batch `bin/run` contract: instead of a
// spawn-and-redirect process, they keep an interactive bash PTY alive as a
// child of this server process. The PTY is reached over a WebSocket (see
// `attach_ws`), so the session has to be tracked in memory.
async function jobs_create_terminal(req, res, note_root_name, note_root)
{
    if (!terminals_enabled()) {
        res.status(403).send('Terminals are off, NOTES_TERMINALS=true turns them on');
        return;
    }
    if (!req.user_uid) {
        res.status(403).send('Terminal requires an authenticated user');
        return;
    }
    if (count_live_terminals(req.user_uid) >= MAX_TERMINALS_PER_USER) {
        res.status(429).send('Too many active terminal sessions');
        return;
    }

    bind_shutdown_hooks();
    await ensure_jobs_dirs(req);

    const uid = await create_job_root(req, 'terminal');
    const job_root = fs_path_resolve(jobs_bucket_root(req, 'active'), uid);
    const now = new Date().toJSON();
    const status = {
        pid: null,
        uid,
        user_uid: req.user_uid,
        note_uid: note_root_name,
        job_name: 'terminal',
        job_kind: 'terminal',
        status: 'queued',
        user_friendly_status: 'Starting terminal',
        // Unguessable per-session secret. The browser WebSocket API can not set
        // headers, so the tty upgrade is authorized by this token rather than by
        // the (non-secret, guessable) user_uid + job uid pair. Only the owner
        // receives it (via this create response and their own job list).
        tty_token: crypto.randomBytes(32).toString('hex'),
        created_at: now,
        started_at: null,
        finished_at: null,
    };

    await fs_mkdirp(fs_path_resolve(job_root, 'tmp'));
    await write_job_status(job_root, status);
    const running_status = spawn_terminal_session({job_root, note_root, status});
    emit_jobs_changed(req.user_uid);

    // Not read from the folder: its status may be half written, and a shell that
    // ended at once has moved the folder away.
    res.status(201).send(running_status);
}

// Returns the status of the job, now running.
function spawn_terminal_session({job_root, note_root, status})
{
    const shell = process.env.SHELL || 'bash';
    const pty = node_pty.spawn(shell, [], {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: note_root,
        env: terminal_env(shell),
    });

    const session = {
        uid: status.uid,
        user_uid: status.user_uid,
        tty_token: status.tty_token,
        job_root,
        pty,
        sockets: new Set(),
        scrollback: [],
        scrollback_size: 0,
        output_size: 0, // of all it has printed, with what is no longer kept
        finished: false,
    };
    terminal_sessions.set(session_key(status.user_uid, status.uid), session);

    const out = {
        ...status,
        pid: pty.pid,
        status: 'running',
        user_friendly_status: 'Terminal running',
        started_at: new Date().toJSON(),
    };
    write_job_status(job_root, out)
        .then(() => emit_jobs_changed(out.user_uid))
        .catch(console.error);

    pty.onData(function (data) {
        // Keep a bounded scrollback so a socket that connects (or reconnects)
        // after the shell already printed something still sees recent output.
        const begin = session.output_size;
        session.output_size += data.length;
        session.scrollback.push(data);
        session.scrollback_size += data.length;
        while (session.scrollback_size > TERMINAL_SCROLLBACK_MAX && session.scrollback.length > 1) {
            session.scrollback_size -= session.scrollback.shift().length;
        }
        for (const ws of session.sockets) {
            ws_send(ws, {type: 'output', data, begin});
        }
    });

    pty.onExit(function ({exitCode, signal}) {
        finish_terminal_session(session, exitCode, signal).catch(console.error);
    });

    return out;
}

async function finish_terminal_session(session, exit_code, signal)
{
    if (session.finished) {
        return;
    }
    session.finished = true;
    terminal_sessions.delete(session_key(session.user_uid, session.uid));

    for (const ws of session.sockets) {
        try {
            ws.close(1000, 'terminal exited');
        }
        catch {
        }
    }
    session.sockets.clear();

    const ok = !exit_code;
    let current;
    try {
        current = await read_job_status(session.job_root);
    }
    catch {
        current = {
            uid: session.uid,
            user_uid: session.user_uid,
            job_name: 'terminal',
            job_kind: 'terminal',
        };
    }

    await finish_job(session.job_root, {
        ...current,
        status: ok ? 'finished' : 'failed',
        user_friendly_status: ok
            ? 'Terminal closed'
            : `Terminal exited (code ${exit_code}${signal ? `, signal ${signal}` : ''})`,
        finished_at: current.finished_at || new Date().toJSON(),
    }, ok ? null : new Error(`Terminal exited with code ${exit_code}${signal ? ` and signal ${signal}` : ''}`));
}

// WebSocket transport for terminal jobs. Attached to the HTTP server in
// `index.js` via `express_run`'s on_server hook.
function attach_ws(server)
{
    bind_shutdown_hooks();

    const wss = new WebSocketServer({noServer: true});

    server.on('upgrade', function (req, socket, head) {
        let url;
        try {
            url = new URL(req.url, 'http://localhost');
        }
        catch {
            socket.destroy();
            return;
        }

        const match = url.pathname.match(/^\/api\/v1\/jobs\/([^/]+)\/tty$/);
        if (!match) {
            socket.destroy();
            return;
        }

        // Not decoded: a safe uid has nothing to decode, and a broken escape in
        // the address, thrown here, would stop the server.
        const uid = match[1];
        if (!is_safe_job_uid(uid)) {
            socket.destroy();
            return;
        }

        const user_uid = resolve_ws_user(req);
        if (user_uid === false) {
            socket.destroy();
            return;
        }

        const session = terminal_sessions.get(session_key(user_uid, uid));
        if (!session || session.finished) {
            socket.destroy();
            return;
        }

        // Authorize by the per-session secret. Without it, knowing the (public)
        // user_uid and job uid would be enough to attach to someone's shell.
        if (!ws_token_ok(session, url.searchParams.get('token'))) {
            socket.destroy();
            return;
        }

        const since = parseInt(url.searchParams.get('since'), 10) || 0;
        wss.handleUpgrade(req, socket, head, function (ws) {
            attach_terminal_socket(session, ws, since);
        });
    });
}

// `since`: how much of the output the page has already, when it has lost its connection.
function attach_terminal_socket(session, ws, since)
{
    session.sockets.add(ws);

    // Replay what it has missed, so the terminal goes on where it was; or all that is
    // kept, when it is new or was away for longer than that.
    const kept_since = session.output_size - session.scrollback_size;
    const begin = (since >= kept_since && since <= session.output_size) ? since : kept_since;
    if (begin < session.output_size) {
        ws_send(ws, {type: 'output', data: session.scrollback.join('').slice(begin - kept_since), begin});
    }

    const heartbeat = setInterval(() => ws_send(ws, {type: 'heartbeat'}), TERMINAL_HEARTBEAT_MS);

    ws.on('message', function (raw) {
        let msg;
        try {
            msg = JSON.parse(raw.toString());
        }
        catch {
            return;
        }

        if (msg.type === 'input' && typeof msg.data === 'string') {
            if (!session.finished) {
                session.pty.write(msg.data);
            }
        }
        else if (msg.type === 'resize') {
            const cols = Math.max(1, Math.min(1000, msg.cols | 0));
            const rows = Math.max(1, Math.min(1000, msg.rows | 0));
            if (!session.finished) {
                try {
                    session.pty.resize(cols, rows);
                }
                catch {
                }
            }
        }
    });

    ws.on('close', function () {
        clearInterval(heartbeat);
        session.sockets.delete(ws);
    });
    ws.on('error', function () {
        session.sockets.delete(ws);
    });
}

function ws_send(ws, msg)
{
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
    }
}

// Resolves the user a WebSocket upgrade belongs to. The browser WebSocket API
// can not set custom headers, so the user is read from the `user` query param
// (falling back to the `x-auth-user` header for non-browser clients). Returns
// `false` when an explicit value is malformed so the upgrade can be rejected.
function resolve_ws_user(req)
{
    let user = req.headers['x-auth-user'];
    if (!user) {
        try {
            user = new URL(req.url, 'http://localhost').searchParams.get('user');
        }
        catch {
            user = null;
        }
    }
    if (user && /[^0-9a-zA-Z_-]/.test(user)) {
        return false;
    }
    return user || null;
}

function session_key(user_uid, uid)
{
    return `${user_uid || ''}::${uid}`;
}

function count_live_terminals(user_uid)
{
    let count = 0;
    for (const session of terminal_sessions.values()) {
        if (session.user_uid === user_uid && !session.finished) {
            count++;
        }
    }
    return count;
}

// Minimal environment for the interactive shell. The full process environment
// is deliberately NOT forwarded: a user typing `env` would otherwise read every
// secret the server holds (e.g. TRUSTED_PROXY_SECRET).
function terminal_env(shell)
{
    const out = {TERM: 'xterm-256color', SHELL: shell};
    for (const key of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ']) {
        if (process.env[key] != null) {
            out[key] = process.env[key];
        }
    }
    return out;
}

// Constant-time comparison of the tty session token supplied on the WebSocket
// upgrade against the one minted when the terminal was created.
function ws_token_ok(session, token)
{
    const expected = Buffer.from(String(session.tty_token || ''));
    const actual = Buffer.from(String(token || ''));
    return expected.length > 0
        && expected.length === actual.length
        && crypto.timingSafeEqual(expected, actual);
}

async function finish_job_process(job_root, code, signal)
{
    const current = await read_job_status(job_root);
    const ok = code === 0;
    const status = ok ? 'finished' : 'failed';
    await finish_job(job_root, {
        ...current,
        status,
        user_friendly_status: current.status === status && current.user_friendly_status
            ? current.user_friendly_status
            : ok ? 'Finished' : `Failed${signal ? ` (${signal})` : ''}`,
        finished_at: current.finished_at || new Date().toJSON(),
    }, ok ? null : new Error(`Job exited with code ${code}${signal ? ` and signal ${signal}` : ''}`));
}

async function finish_job(job_root, status, error)
{
    status = {
        ...status,
        uid: status.uid || path.basename(job_root),
        status: status.status || 'failed',
    };

    if (error) {
        const error_file = fs_path_resolve(job_root, 'error.txt');
        if (!await fs_exists(error_file)) {
            await fs_write(error_file, error.stack || error.message || String(error));
        }
    }
    const target_bucket = status.status === 'finished' ? 'finished' : 'failed';
    const target_bucket_root = job_root_bucket(job_root, target_bucket);

    await write_job_status(job_root, status);
    await fs_mkdirp(target_bucket_root);

    const target = fs_path_resolve(target_bucket_root, status.uid);
    if (await fs_exists(target)) {
        return;
    }
    await cache_api_notes_invalidate({user_dir: job_root_user_dir(job_root)}, status.note_uid);
    await fs_rename(job_root, target);
    emit_jobs_changed(status.user_uid);
}

function job_root_user_dir(job_root)
{
    return path.dirname(path.dirname(path.dirname(job_root)));
}

async function read_job_status(job_root)
{
    return JSON.parse(await fs_read_utf8(fs_path_resolve(job_root, 'status.json')));
}

async function write_job_status(job_root, status)
{
    await fs_write_json(fs_path_resolve(job_root, 'status.json'), status);
}

async function ensure_jobs_dirs(req)
{
    await Promise.all(['active', 'finished', 'failed', 'confirmed'].map(v => fs_mkdirp(jobs_bucket_root(req, v))));
}

// Returns the uid of a new job, whose folder in active/ is made here: two jobs
// started at the same moment never share one.
async function create_job_root(req, job_name)
{
    const base = `${now_fs()}-${job_name}`;
    for (let i = 0; ; ++i) {
        const uid = i ? `${base}-${i + 1}` : base;
        const past_buckets = ['finished', 'failed', 'confirmed'];
        const found = await Promise.all(past_buckets.map(v => fs_exists(fs_path_resolve(jobs_bucket_root(req, v), uid))));
        if (!found.some(Boolean) && await mkdir_excl(fs_path_resolve(jobs_bucket_root(req, 'active'), uid))) {
            return uid;
        }
    }
}

// Returns whether the name was free.
async function mkdir_excl(dir)
{
    try {
        await fs.promises.mkdir(dir);
        return true;
    }
    catch (error) {
        if (error.code === 'EEXIST') {
            return false;
        }
        throw error;
    }
}

function jobs_bucket_root(req, bucket)
{
    return fs_path_resolve(req.user_dir, 'jobs', bucket);
}

function emit_jobs_changed(user_uid)
{
    emit_jobs_event(user_uid, 'jobs_changed', {});
}

function watch_job_status(job_root, user_uid)
{
    try {
        return fs.watch(job_root, {persistent: false}, function (event, filename) {
            if (filename === 'status.json') {
                emit_jobs_changed(user_uid);
            }
        });
    }
    catch {
        return {close: function () {}};
    }
}

function emit_jobs_event(user_uid, event, data)
{
    const clients = jobs_events.get(jobs_event_user_key(user_uid));
    if (!clients) {
        return;
    }

    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
        res.write(message);
    }
}

function bind_shutdown_hooks()
{
    if (shutdown_hooks_bound) {
        return;
    }
    shutdown_hooks_bound = true;
    process.once('SIGINT', close_jobs_event_streams);
    process.once('SIGTERM', close_jobs_event_streams);
}

function close_jobs_event_streams()
{
    for (const clients of jobs_events.values()) {
        for (const res of clients) {
            res.end();
        }
    }
    jobs_events.clear();

    for (const session of terminal_sessions.values()) {
        try {
            session.pty.kill();
        }
        catch {
        }
    }
}

function jobs_event_user_key(user_uid)
{
    return user_uid || '';
}

function job_root_bucket(job_root, bucket)
{
    return fs_path_resolve(path.dirname(path.dirname(job_root)), bucket);
}

function is_safe_job_name(value)
{
    return /^[a-z0-9][a-z0-9_-]*$/.test(value);
}

function is_safe_job_uid(value)
{
    return /^[0-9]{8}_[0-9]{6}-[a-z0-9][a-z0-9_-]*(?:-[0-9]+)?$/.test(value);
}

function pid_exists(pid)
{
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === 'EPERM';
    }
}

function now_fs()
{
    const now = new Date();
    return [
        now.getFullYear(),
        now.getMonth() + 1,
        now.getDate(),
        'xx',
        now.getHours(),
        now.getMinutes(),
        now.getSeconds()
    ].map(v => v.toString().padStart(2, '0')).join('').replace('xx', '_');
}

function fcmp_strings_ascii(a, b)
{
    return a < b ? -1 : a > b ? 1 : 0;
}

module.exports = routes;
module.exports.attach_ws = attach_ws;
