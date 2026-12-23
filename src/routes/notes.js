const Promise = require('bluebird');
const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const cache_api_notes = require('../helpers/cache_api_notes');
const cache_api_notes_invalidate = require('../helpers/cache_api_notes_invalidate');
const compute_note_uids = require('../helpers/compute_note_uids');
const crypto = require('crypto');
const express_send_file = require('../helpers/express/express_send_file');
const express_upload = require('../helpers/express/express_upload');
const file_meta_cache = require('../helpers/file_meta_cache');
const fs_exists = require('@vbarbarosh/node-helpers/src/fs_exists');
const fs_lstat = require('@vbarbarosh/node-helpers/src/fs_lstat');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_move_excl = require('../helpers/fs_move_excl');
const fs_path_dirname = require('@vbarbarosh/node-helpers/src/fs_path_dirname');
const fs_path_resolve = require('@vbarbarosh/node-helpers/src/fs_path_resolve');
const fs_path_safe_relative = require('../helpers/fs_path_safe_relative');
const fs_path_strict_resolve = require('../helpers/fs_path_strict_resolve');
const fs_prune_empty_dirs = require('../helpers/fs_prune_empty_dirs');
const fs_read_utf8 = require('@vbarbarosh/node-helpers/src/fs_read_utf8');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');
const fs_rename = require('@vbarbarosh/node-helpers/src/fs_rename');
const fs_rmrf = require('@vbarbarosh/node-helpers/src/fs_rmrf');
const fs_write = require('@vbarbarosh/node-helpers/src/fs_write');
const fs_write_atomic = require('../helpers/fs_write_atomic');
const fs_write_over_file = require('../helpers/fs_write_over_file');
const fs_write_unique_file = require('../helpers/fs_write_unique_file');
const harden_download_headers = require('../helpers/harden_download_headers');
const make = require('@vbarbarosh/type-helpers');
const note_file_item = require('../helpers/note_file_item');
const resolve_note = require('../helpers/resolve_note');
const resolve_note_root_name = require('../helpers/resolve_note_root_name');

// The list shows its notes whole, each time it is opened: 1 MB of text takes a second there, or
// three when it is one table, and four times as long on a phone.
const NOTE_TEXT_MAX_MB = 1;

const routes = [
    {req: 'GET /api/v1/notes', fn: notes_list},
    {req: 'GET /api/v1/notes/:note_uid/files', fn: notes_files_list},
    {req: 'HEAD /api/v1/notes/:note_uid/files/{*path}', fn: notes_file_fetch},
    {req: 'GET /api/v1/notes/:note_uid/files/{*path}', fn: notes_file_fetch},
    {req: 'GET /api/v1/notes/:note_uid', fn: notes_fetch},
    {req: 'POST /api/v1/notes', fn: notes_create},
    {req: 'POST /api/v1/notes/:note_uid/files', fn: express_upload({field: 'file', max_mb: 50}, notes_upload_file)},
    {req: 'PATCH /api/v1/notes/:note_uid', fn: notes_update},
    {req: 'PUT /api/v1/notes/:note_uid/files/{*path}', fn: express_upload({field: 'file', max_mb: 50}, notes_file_put)},
    {req: 'PATCH /api/v1/notes/:note_uid/files/{*path}', fn: notes_file_move},
    {req: 'DELETE /api/v1/notes/:note_uid', fn: notes_remove},
    {req: 'DELETE /api/v1/notes/:note_uid/files/{*path}', fn: notes_remove_file},
];

// GET /api/v1/notes?q=xxx&uid=xxx&created_after=xxx&created_before=xxx&limit=xxx&offset=xxx
async function notes_list(req, res)
{
    const notes = await cache_api_notes(req, null, () => read_notes_list(req));
    res.send(list_response(filter_notes(notes.items, req.query), req.query));
}

function filter_notes(items, query)
{
    const filters = {};

    const q = make(query.q, {type: 'str'}).toLowerCase();
    if (q) {
        filters.q = q;
        items = items.filter(v => [v.uid, v.name, v.body].some(vv => vv.toLowerCase().includes(q)));
    }

    const uid = make(query.uid, {type: 'str'});
    if (uid) {
        filters.uid = uid;
        items = items.filter(v => v.uid === uid);
    }

    const created_after = date_ms(query.created_after);
    if (created_after !== null) {
        filters.created_after = new Date(created_after).toJSON();
        items = items.filter(v => date_ms(v.created_at) >= created_after);
    }

    const created_before = date_ms(query.created_before);
    if (created_before !== null) {
        filters.created_before = new Date(created_before).toJSON();
        items = items.filter(v => date_ms(v.created_at) <= created_before);
    }

    return {items, filters};
}

async function read_notes_list(req)
{
    const d = `${req.user_dir}/notes`;
    if (!await fs_exists(d)) {
        await fs_mkdirp(d);
    }
    const names = (await fs_readdir(d)).filter(v => !v.startsWith('.'));
    const uid_by_root_name = compute_note_uids(names);
    const items = (await Promise.all(names.map(v => read_note_or_null(req, uid_by_root_name.get(v), v)))).filter(Boolean);

    return {items: items.sort((b, a) => fcmp_strings_ascii(a.uid, b.uid))};
}

// One entry which can not be read, such as a stray file in notes/, must not hide
// all the others.
async function read_note_or_null(req, uid, note_root_name)
{
    try {
        const note = await cache_api_notes(req, note_root_name, () => read_note(req, note_root_name));
        return {uid, ...note};
    }
    catch (error) {
        return skip_entry(req, note_root_name, error);
    }
}

// Leaves out an entry for a fault of its own. When the server is out of file
// handles any entry would fail, and a list without it would be kept.
function skip_entry(req, name, error)
{
    if (error.code === 'EMFILE' || error.code === 'ENFILE') {
        throw error;
    }
    req.log(`[entry_skipped] name=${JSON.stringify(name)} error=${JSON.stringify(error.message)}`);
    return null;
}

// GET /api/v1/notes/:note_uid
async function notes_fetch(req, res)
{
    const {uid, root_name} = await resolve_note(req.user_dir, req.params.note_uid);
    const note = await cache_api_notes(req, root_name, () => read_note(req, root_name));
    res.send({uid, ...note});
}

// GET /api/v1/notes/:note_uid/files?q=xxx&mime=xxx&limit=xxx&offset=xxx
async function notes_files_list(req, res)
{
    const note_root_name = await resolve_note_root_name(req.user_dir, req.params.note_uid);
    const note = await cache_api_notes(req, note_root_name, () => read_note(req, note_root_name));
    res.send(list_response(filter_note_files(note.files, req.query), req.query));
}

function filter_note_files(items, query)
{
    const filters = {};

    const q = make(query.q, {type: 'str'}).toLowerCase();
    if (q) {
        filters.q = q;
        items = items.filter(v => v.path.toLowerCase().includes(q));
    }

    const mime = make(query.mime, {type: 'str'});
    if (mime) {
        filters.mime = mime;
        items = items.filter(v => v.mime.startsWith(mime));
    }

    return {items, filters};
}

// GET|HEAD /api/v1/notes/:note_uid/files/*
async function notes_file_fetch(req, res)
{
    const target = await resolve_note_file_target(req);
    if (!await file_exists(target.file_path)) {
        res.status(404).send('File Not Found');
        return;
    }

    harden_download_headers(res, target.file_path);
    express_send_file(res, target.file_path);
}

// POST /api/v1/notes
async function notes_create(req, res)
{
    const body = note_text_from_body(req.body);
    const name = req.body.name;

    const uid = await create_note_dir(req.user_dir, body);
    await cache_api_notes_invalidate(req);

    res.status(201).json({uid, name, prefix: `/r/${uid}/`});
}

// The folder comes into notes/ whole, with its text, so a list never meets half
// a note. Its name is a second no other note has: two notes made at once never
// share a folder.
async function create_note_dir(user_dir, text)
{
    const notes_root = `${user_dir}/notes`;
    const temp_dir = `${user_dir}/temp-uploads/${crypto.randomUUID()}`;

    await fs_mkdirp(notes_root);
    await fs_mkdirp(temp_dir);
    try {
        await fs_write(`${temp_dir}/README.md`, text);
        const names = await fs_readdir(notes_root);
        return await take_free_second(async function (uid) {
            return !names.some(v => v.startsWith(uid)) && rename_dir_excl(temp_dir, `${notes_root}/${uid}`);
        });
    }
    catch (error) {
        await fs_rmrf(temp_dir);
        throw error;
    }
}

// Tries one second after another, from now on, until `take` returns true: the
// name made of it was free and is taken. Returns that second.
async function take_free_second(take)
{
    for (let ms = Date.now(); ; ms += 1000) {
        const second = now_fs(new Date(ms));
        if (await take(second)) {
            return second;
        }
    }
}

// Returns whether the name was free. A folder with anything in it is never
// replaced by a rename.
async function rename_dir_excl(source_dir, target_dir)
{
    try {
        await fs_rename(source_dir, target_dir);
        return true;
    }
    catch (error) {
        if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST') {
            return false;
        }
        throw error;
    }
}

// Returns whether the name was free.
async function move_file_excl(source_file, target_file)
{
    await fs_mkdirp(fs_path_dirname(target_file));
    try {
        await fs_move_excl(source_file, target_file);
        return true;
    }
    catch (error) {
        if (error.code === 'EEXIST') {
            return false;
        }
        throw error;
    }
}

// POST /api/v1/notes/:note_uid/files | file=@/path/to/file
// POST /api/v1/notes/:note_uid/files?overwrite=1 | file=@/path/to/file
async function notes_upload_file(req, res)
{
    const file = req.file;
    if (!file) {
        res.status(400).send('No file was provided');
        return;
    }

    const note_uid = await resolve_note_root_name(req.user_dir, req.params.note_uid);
    const meta_root = `${req.user_dir}/notes.meta`;
    const d = `${req.user_dir}/notes/${note_uid}`;
    const files_root = fs_path_resolve(d, 'files');
    const overwrite = request_overwrite(req);
    const file_path = overwrite
        ? await fs_write_over_file(files_root, file)
        : await fs_write_unique_file(files_root, file);

    const lstat = await fs_lstat(file_path);
    const path = fs_path_safe_relative(files_root, file_path);
    if (overwrite) {
        await file_meta_cache.remove_file_meta_cache(meta_root, `${note_uid}/files/${path}`, `${req.user_dir}/thumbnails`);
    }
    await cache_api_notes_invalidate(req, note_uid);
    res.send(await note_file_item({user_dir: req.user_dir, note_uid, path, lstat}));
}

// PUT /api/v1/notes/:note_uid/files/{*path} | file=@/path/to/file
// PUT /api/v1/notes/:note_uid/files/{*path}?overwrite=0 | file=@/path/to/file
async function notes_file_put(req, res)
{
    const file = req.file;
    if (!file) {
        res.status(400).send('No file was provided');
        return;
    }

    const target = await resolve_note_file_target(req);
    const exists = await fs_exists(target.file_path);
    if (exists && !await file_exists(target.file_path)) {
        res.status(409).send('A directory exists at the requested path');
        return;
    }

    if (req.query.overwrite !== '0') {
        await fs_mkdirp(fs_path_dirname(target.file_path));
        await fs_rename(file.path, target.file_path);
    }
    else if (!await move_file_excl(file.path, target.file_path)) {
        res.status(409).send('A file exists at the requested path');
        return;
    }

    await file_meta_cache.remove_file_meta_cache(
        `${req.user_dir}/notes.meta`,
        `${target.note_uid}/files/${target.path}`,
        `${req.user_dir}/thumbnails`,
    );
    await cache_api_notes_invalidate(req, target.note_uid);

    const item = await note_file_item({user_dir: req.user_dir, note_uid: target.note_uid, path: target.path});
    res.location(item.url).status(exists ? 200 : 201).send(item);
}

// PATCH /api/v1/notes/:note_uid/files/{*path} body={path}
async function notes_file_move(req, res)
{
    const source = await resolve_note_file_target(req);
    if (!await file_exists(source.file_path)) {
        res.status(404).send('File Not Found');
        return;
    }

    const destination_path = make_file_path(req.body?.path);
    const destination_file = fs_path_strict_resolve(source.files_root, destination_path);
    if (destination_file === source.file_path) {
        res.send(await note_file_item({user_dir: req.user_dir, note_uid: source.note_uid, path: source.path}));
        return;
    }

    if (!await move_file_excl(source.file_path, destination_file)) {
        res.status(409).send('Destination already exists');
        return;
    }

    const meta_root = `${req.user_dir}/notes.meta`;
    const thumbnails_root = `${req.user_dir}/thumbnails`;
    await file_meta_cache.remove_file_meta_cache(meta_root, `${source.note_uid}/files/${source.path}`, thumbnails_root);
    await file_meta_cache.remove_file_meta_cache(meta_root, `${source.note_uid}/files/${destination_path}`, thumbnails_root);
    await fs_prune_empty_dirs(source.files_root, fs_path_dirname(source.file_path));
    await cache_api_notes_invalidate(req, source.note_uid);

    res.send(await note_file_item({
        user_dir: req.user_dir,
        note_uid: source.note_uid,
        path: destination_path,
    }));
}

// PATCH /api/v1/notes/:note_uid body=xxx
async function notes_update(req, res)
{
    const note_uid = await resolve_note_root_name(req.user_dir, req.params.note_uid);
    const body = note_text_from_body(req.body);

    const d = `${req.user_dir}/notes/${note_uid}`;

    if (!is_note_root_name(note_uid) && !await fs_exists(`${d}/README.md`)) {
        res.status(404).send('Note not found');
        return;
    }

    await fs_write_atomic(`${d}/README.md`, body);
    await cache_api_notes_invalidate(req, note_uid);
    res.status(204).send();
}

// DELETE /api/v1/notes/:note_uid
async function notes_remove(req, res)
{
    const note_uid = await resolve_note_root_name(req.user_dir, req.params.note_uid);

    const meta_root = `${req.user_dir}/notes.meta`;
    const trash_root = `${req.user_dir}/trash-bin`;
    await fs_mkdirp(trash_root);
    await take_free_second(v => rename_dir_excl(`${req.user_dir}/notes/${note_uid}`, `${trash_root}/${v}-${note_uid}`));
    await file_meta_cache.remove_dir_meta_cache(meta_root, note_uid, `${req.user_dir}/thumbnails`);
    await cache_api_notes_invalidate(req, note_uid);

    res.send();
}

// DELETE /api/v1/notes/:note_uid/files/{*path}
async function notes_remove_file(req, res)
{
    const source = await resolve_note_file_target(req);
    const meta_root = `${req.user_dir}/notes.meta`;
    const trash_root = `${req.user_dir}/trash-bin`;

    if (!await file_exists(source.file_path)) {
        res.status(404).send('File Not Found');
        return;
    }

    await take_free_second(v => move_file_excl(source.file_path, `${trash_root}/${v}-${source.note_uid}/files/${source.path}`));
    await fs_prune_empty_dirs(source.files_root, fs_path_dirname(source.file_path));
    await file_meta_cache.remove_file_meta_cache(meta_root, `${source.note_uid}/files/${source.path}`, `${req.user_dir}/thumbnails`);
    await cache_api_notes_invalidate(req, source.note_uid);
    res.send();
}

// The text of a note as it is stored, from the body of a request.
function note_text_from_body(body)
{
    if (typeof body?.body !== 'string') {
        throw new UserFriendlyError('The text is missing: send it as JSON, {"body": "…"}');
    }
    const text = body.body.trim();
    if (Buffer.byteLength(text) > NOTE_TEXT_MAX_MB*1024*1024) {
        throw Object.assign(new UserFriendlyError(`The text is longer than ${NOTE_TEXT_MAX_MB} MB: attach it as a file`), {status: 413});
    }
    return `${text}\n`;
}

async function resolve_note_file_target(req)
{
    const note_uid = await resolve_note_root_name(req.user_dir, req.params.note_uid);
    const path = make_file_path(req.params.path?.join('/'));
    const files_root = fs_path_resolve(req.user_dir, 'notes', note_uid, 'files');
    return {
        note_uid,
        path,
        files_root,
        file_path: fs_path_strict_resolve(files_root, path),
    };
}

function make_file_path(value)
{
    try {
        value = typeof value === 'string' ? value : '';
        fs_path_strict_resolve('/files', value);
        return value;
    }
    catch {
        throw new UserFriendlyError('Invalid file path');
    }
}

async function file_exists(path)
{
    try {
        return (await fs_lstat(path)).isFile();
    }
    catch (error) {
        // Nor can there be one below a file, or with a name longer than a disk takes.
        if (['ENAMETOOLONG', 'ENOENT', 'ENOTDIR'].includes(error.code)) {
            return false;
        }
        throw error;
    }
}

// All of a note but its uid: that depends on the names of the other folders (compute_note_uids), and
// what is read here is kept until this note changes.
async function read_note(req, note_root_name)
{
    const d = `${req.user_dir}/notes`;
    const lstat = await fs_lstat(`${d}/${note_root_name}`);

    let i = note_root_name.indexOf('-');
    if (i === -1) {
        i = note_root_name.length;
    }

    const files = [];
    if (await fs_exists(`${d}/${note_root_name}/files`)) {
        await fs_walk(`${d}/${note_root_name}/files`, async function (lstat, path) {
            files.push(await note_file_item({
                user_dir: req.user_dir,
                note_uid: note_root_name,
                path,
                lstat,
            }));
        }, function (error, path) {
            skip_entry(req, `${note_root_name}/files/${path}`, error);
        });
    }
    files.sort(function (a, b) {
        return (str_count(b.path, '/') - str_count(a.path, '/')) || fcmp_strings_ascii(a.path, b.path);
    });

    return {
        name: note_root_name.slice(i + 1),
        body: await read_note_text(d, note_root_name),
        prefix: `/r/${encodeURIComponent(note_root_name)}/`,
        files,
        created_at: lstat.birthtime,
        updated_at: lstat.ctime,
    };
}

// A note without its README.md is a note with an empty text: its files are
// still there to be opened. Any other folder without one is not a note, and a
// note deleted meanwhile is gone with its folder.
async function read_note_text(notes_root, note_root_name)
{
    const d = `${notes_root}/${note_root_name}`;
    try {
        return await fs_read_utf8(`${d}/README.md`);
    }
    catch (error) {
        if (error.code === 'ENOENT' && is_note_root_name(note_root_name) && await fs_exists(d)) {
            return '';
        }
        throw error;
    }
}

// Whether the folder is named as the app names a note: the second it was made
// in, with or without a name after it.
function is_note_root_name(name)
{
    return /^\d{8}_\d{6}(?:-|$)/.test(name);
}

// Gives every file under `root` to `callback`. An entry which can not be read,
// such as a link to nowhere, a name in an old encoding or a file deleted
// meanwhile, goes to `on_error`, and the others follow.
async function fs_walk(root, callback, on_error)
{
    const lifo = [];
    lifo.push('');
    while (lifo.length > 0) {
        const name1 = lifo.pop();
        try {
            const lstat = await fs_lstat(`${root}/${name1}`);
            if (lstat.isDirectory()) {
                const names = await fs_readdir(`${root}/${name1}`);
                for (const name2 of names) {
                    lifo.push(`${name1}/${name2}`);
                }
            }
            else {
                await callback(lstat, name1.slice(1));
            }
        }
        catch (error) {
            on_error(error, name1.slice(1));
        }
    }
}

function request_overwrite(req)
{
    return req.query?.overwrite === '1' || req.body?.overwrite === '1' || req.body?.overwrite === 1;
}

function now_fs(now = new Date())
{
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

function date_ms(value)
{
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
}

function fcmp_strings_ascii(a, b)
{
    return a < b ? -1 : a > b ? 1 : 0;
}

function str_count(str, ch)
{
    return str.split(ch).length - 1;
}

module.exports = routes;
