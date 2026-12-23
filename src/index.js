#!/usr/bin/env node

const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const body_parser = require('body-parser');
const cli = require('@vbarbarosh/node-helpers/src/cli');
const crypto = require('crypto');
const express = require('express');
const express_log = require('@vbarbarosh/express-helpers/src/express_log');
const express_params = require('@vbarbarosh/express-helpers/src/express_params');
const express_routes = require('./helpers/express/express_routes');
const express_run = require('./helpers/express/express_run');
const express_send_text = require('./helpers/express/express_send_text');
const express_static_html = require('./helpers/express/express_static_html');
const file_meta_cache = require('./helpers/file_meta_cache');
const fs = require('fs');
const fs_exists = require('@vbarbarosh/node-helpers/src/fs_exists');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_path_dirname = require('@vbarbarosh/node-helpers/src/fs_path_dirname');
const fs_path_resolve = require('@vbarbarosh/node-helpers/src/fs_path_resolve');
const fs_path_safe_resolve = require('./helpers/fs_path_safe_resolve');
const harden_download_headers = require('./helpers/harden_download_headers');
const html_page_send = require('./helpers/html_page_send');
const make = require('@vbarbarosh/type-helpers');
const remove_old_uploads = require('./helpers/remove_old_uploads');
const resolve_note_path = require('./helpers/resolve_note_path');
const resolve_note_root_name = require('./helpers/resolve_note_root_name');
const sharp = require('sharp');

const THUMBNAIL_VERSION = 'v3';
const PORT = process.env.PORT || 3000;
const LISTEN = process.env.LISTEN || '127.0.0.1';

cli(main);

async function main()
{
    await fs_mkdirp(`${__dirname}/../data/logs`);

    const app = express();

    app.use(security_headers);
    app.use(x_perf);
    app.use(express_log({
        file: log_file,
        // Redact credentials from the request-header dump before it is written.
        append: write_log,
    }));
    const static_root = fs_path_resolve(__dirname, 'static');
    app.use(express_static_html(static_root));
    app.use(express.static(static_root, {setHeaders: static_cache_headers}));
    app.use(body_parser.json());

    const data_dir = fs_path_resolve(__dirname, '../data');

    // The current user is read from the `X-Auth-User` header injected by the
    // authwall reverse proxy. When TRUSTED_PROXY_SECRET is set, the app only
    // honors that header on requests that also carry a matching `X-Auth-Secret`,
    // proving the request came from the proxy rather than from a client that
    // reached the app port directly and spoofed an identity. Configure the same
    // value on the proxy so it forwards the secret.
    const proxy_secret = process.env.TRUSTED_PROXY_SECRET || null;
    if (!proxy_secret) {
        console.warn('[auth] TRUSTED_PROXY_SECRET is not set — X-Auth-User is trusted unconditionally. Do not expose this app without a proxy that controls that header.');
    }

    app.use(function (req, res, next) {
        const claimed_user = req.headers['x-auth-user'] ?? null;

        if (proxy_secret && claimed_user && !secret_ok(req.headers['x-auth-secret'], proxy_secret)) {
            res.status(403).send('Forbidden: untrusted X-Auth-User');
            return;
        }

        req.user_uid = claimed_user;

        if (!req.user_uid) {
            req.user_dir = data_dir;
        }
        else {
            if (req.user_uid.match(/[^0-9a-zA-Z_-]/)) {
                next(new Error(`Invalid user_uid: ${req.user_uid}`));
                return;
            }
            req.user_dir = fs_path_safe_resolve(data_dir, `users/${req.user_uid}`);
        }

        next();
    });

    const jobs_routes = require('./routes/jobs');

    express_routes(app, [
        {req: 'GET /', fn: echo},
        {req: 'GET /r/{*path}.meta', fn: data_meta},
        {req: 'GET /r/:note_uid', fn: note_page},
        {req: 'GET /r/{*path}', fn: data_fetch},
        {req: 'GET /t/:size/{*path}', fn: thumbnail},
        ...require('./routes/notes'),
        ...jobs_routes,
        ...require('./routes/files'),
        {req: 'ALL /{*path}', fn: page404},
    ]);

    app.use(error_handler);

    // Every hour, and now: the server may have ended while files were on their way.
    setInterval(remove_old_uploads, 3600*1000, data_dir).unref();
    remove_old_uploads(data_dir);

    await express_run(app, PORT, LISTEN, jobs_routes.attach_ws);

    function log_file() {
        return `${__dirname}/../data/logs/http-${new Date().toJSON().substring(0, 10)}.log`;
    }

    // A log which can not be written, on a full disk, must not stop the server:
    // the notes can still be read.
    async function write_log(message) {
        try {
            await fs.promises.appendFile(log_file(), `[${new Date().toJSON()}]${redact_log(message)}\n`);
        }
        catch (error) {
            console.error(`[write_log] ${error.message}`);
        }
    }
}

// GET /
async function echo(req, res)
{
    res.status(200).send(express_params(req));
}

// Baseline security headers on every response (including static assets). The
// script/style sources are a superset of what the SPA and bundled mini-apps
// already load, so this does not break them; the value is object-src/base-uri/
// form-action/frame-ancestors (clickjacking, base-tag and form-exfil defense)
// plus nosniff and a restrictive referrer policy. A tighter script-src would
// require dropping runtime Vue template compilation (vue.global + inline).
const CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://esm.sh",
    "style-src 'self' 'unsafe-inline' https:",
    "img-src * data: blob:",
    "media-src 'self' https: blob:",
    "font-src 'self' https: data:",
    // The CDN origins are needed for source maps, which DevTools fetches with
    // fetch() rather than as a script.
    "connect-src 'self' ws: wss: https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://esm.sh",
    "frame-src 'self' https: blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
].join('; ');

function security_headers(req, res, next)
{
    res.set('Content-Security-Policy', CSP);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'SAMEORIGIN');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Cross-Origin-Opener-Policy', 'same-origin');
    // The app's own pages record notes; a frame of another origin gets neither device.
    res.set('Permissions-Policy', 'geolocation=(), microphone=(self), camera=(self)');
    next();
}

// Removes credentials from a formatted log line before it is persisted. The
// request-header dump is JSON, so cookie/authorization/proxy-secret values are
// quoted strings; the identity (x-auth-user) is kept as a non-secret audit key.
function redact_log(message)
{
    return String(message).replace(
        /("(?:cookie|set-cookie|authorization|proxy-authorization|x-auth-secret)":\s*")(?:[^"\\]|\\.)*(")/gi,
        '$1[redacted]$2',
    );
}

// Constant-time comparison of the proxy secret forwarded on a request against
// the configured TRUSTED_PROXY_SECRET.
function secret_ok(provided, expected)
{
    const a = Buffer.from(String(provided ?? ''));
    const b = Buffer.from(String(expected));
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function x_perf(req, res, next)
{
    const started = process.hrtime.bigint();
    const writeHead = res.writeHead;

    res.writeHead = function (...args) {
        const seconds = Number(process.hrtime.bigint() - started)/1e9;
        res.setHeader('x-perf', `${seconds.toFixed(2)}s`);
        return writeHead.apply(this, args);
    };

    next();
}

// ALL /{*path}
async function page404(req, res)
{
    express_send_text(res, 404, `Page not found: ${req.path}`);
}

// GET /r/:note_uid → single-note page (files are served from /r/:note_uid/files/*)
async function note_page(req, res)
{
    try {
        await resolve_note_root_name(req.user_dir, req.params.note_uid);
    }
    catch (error) {
        if (error instanceof UserFriendlyError) {
            express_send_text(res, error.status || 400, error.message);
            return;
        }
        throw error;
    }

    await html_page_send(res, fs_path_resolve(__dirname, 'static'), fs_path_resolve(__dirname, 'static/note.html'), req.user_uid);
}

// Pages carry `?v=<mtime>` on their asset references (see html_page_send), so
// an asset fetched under a tag never changes: a new deployment changes the
// tag instead. Untagged requests keep revalidating.
function static_cache_headers(res)
{
    if (res.req.query.v) {
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
}

// GET /r/{*path}
async function data_fetch(req, res)
{
    const rel = await resolve_note_path(req.user_dir, req.params.path?.join('/') ?? '');

    const base = `${req.user_dir}/notes`;

    let full;
    try {
        full = fs_path_safe_resolve(base, rel);
    }
    catch {
        res.status(400).send('Invalid path');
        return;
    }

    try {
        harden_download_headers(res, full);
        await new Promise(function (resolve, reject) {
            res.sendFile(full, function (error) {
                if (error) {
                    reject(error);
                }
                else {
                    resolve();
                }
            });
        });
    }
    catch (error) {
        if (error.code === 'ENOENT' || error.status === 404 || error.statusCode === 404) {
            if (!res.headersSent) {
                res.status(404).send('Not Found');
            }
            else {
                res.end();
            }
            return;
        }
        throw error;
    }
}

// GET /r/{*path}.meta
async function data_meta(req, res)
{
    const rel = req.params.path?.join('/') ?? '';

    if (!rel) {
        res.status(404).send('Not Found');
        return;
    }

    try {
        const meta = await file_meta_cache({
            notes_root: `${req.user_dir}/notes`,
            notes_meta_root: `${req.user_dir}/notes.meta`,
            relative: await resolve_note_path(req.user_dir, rel),
        });
        res.json(meta);
    }
    catch (error) {
        if (error.code === 'ENOENT' || error.status === 404) {
            res.status(404).send('Not Found');
            return;
        }
        throw error;
    }
}

// GET /t/:size/{*path}
async function thumbnail(req, res)
{
    const size = make(req.params.size, {type: 'int', min: 32, max: 2048, default: 1024});
    const rel = make(req.params.path?.join('/'), {type: 'str', default: ''});

    const meta = await file_meta_cache({
        notes_root: `${req.user_dir}/notes`,
        notes_meta_root: `${req.user_dir}/notes.meta`,
        relative: await resolve_note_path(req.user_dir, rel),
    });

    if (meta.type !== 'image') {
        res.status(400).send('Not an image');
        return;
    }

    set_thumbnail_cache_headers(res, meta, size);
    if (req.headers['if-none-match'] === res.getHeader('etag')) {
        res.status(304).send();
        return;
    }

    const source_file = `${req.user_dir}/notes/${meta.source.relative}`;
    if (meta.mime === 'image/svg+xml') {
        harden_download_headers(res, source_file);
        res.type(meta.mime).sendFile(source_file);
        return;
    }

    const thumbnail_file = `${req.user_dir}/thumbnails/${THUMBNAIL_VERSION}/${size}/notes/${meta.source.relative}`;
    if (await fs_exists(thumbnail_file)) {
        res.type(meta.mime).sendFile(thumbnail_file);
        return;
    }

    await fs_mkdirp(fs_path_dirname(thumbnail_file));
    await sharp(source_file).resize({width: size, fit: 'inside', withoutEnlargement: true}).toFile(thumbnail_file);
    res.type(meta.mime).sendFile(thumbnail_file);
}

function set_thumbnail_cache_headers(res, meta, size)
{
    res.set({
        'Cache-Control': 'private, max-age=0, must-revalidate',
        'ETag': `"thumbnail-${THUMBNAIL_VERSION}-${size}-${meta.sha256}"`,
        'Last-Modified': new Date(meta.source.mtime_ms).toUTCString(),
    });
}

async function error_handler(error, req, res, next)
{
    if (error.code === 'ENOENT' || error.status === 404 || error.statusCode === 404) {
        res.status(404).send('Not Found');
        return;
    }

    try {
        const details = {
            status: error.response?.status,
            body: error.response?.data,
            headers: error.response?.headers,
            stack: error.stack,
            url: req.url,
            originalUrl: req.originalUrl,
        };
        req.log(`[error_handler] ⚠️ ${JSON.stringify(details)}`);
    }
    catch {
        req.log(`[error_handler] ⚠️ ${JSON.stringify(error.stack).slice(1, -1)} url=${req.url} originalUrl=${req.originalUrl}`);
    }

    if (error.code === 'ENOSPC' || error.code === 'EDQUOT') {
        res.status(507).send({error: 'No room left on the disk of the server'});
    }
    else if (error instanceof UserFriendlyError) {
        res.status(400).send({error: error.message});
    }
    else {
        res.status(400).send({error: 'An error occurred'})
    }
}
