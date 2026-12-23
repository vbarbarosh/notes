const cache_api_notes_invalidate = require('../helpers/cache_api_notes_invalidate');
const crypto = require('crypto');
const express_upload = require('../helpers/express/express_upload');
const file_meta_cache = require('../helpers/file_meta_cache');
const fs = require('fs');
const fs_lstat = require('@vbarbarosh/node-helpers/src/fs_lstat');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_path_safe_relative = require('../helpers/fs_path_safe_relative');
const fs_read_json = require('@vbarbarosh/node-helpers/src/fs_read_json');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');
const fs_rename = require('@vbarbarosh/node-helpers/src/fs_rename');
const fs_rm = require('@vbarbarosh/node-helpers/src/fs_rm');
const fs_rmrf = require('@vbarbarosh/node-helpers/src/fs_rmrf');
const fs_write_json = require('@vbarbarosh/node-helpers/src/fs_write_json');
const fs_write_over_file = require('../helpers/fs_write_over_file');
const fs_write_unique_file = require('../helpers/fs_write_unique_file');
const ignore = require('@vbarbarosh/node-helpers/src/ignore');
const note_file_item = require('../helpers/note_file_item');
const resolve_note_root_name = require('../helpers/resolve_note_root_name');
const {pipeline} = require('stream/promises');

// An id becomes a part of a path, so only one of the shape files_upload_start
// gives is looked up.
const UPLOAD_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const routes = [
    {req: 'POST /api/v1/files/upload/start', fn: files_upload_start},
    {req: 'POST /api/v1/files/upload/:upload_id/assemble', fn: files_upload_assemble},
    {req: 'POST /api/v1/files/upload/:upload_id/chunk/:chunk_index', fn: express_upload({field: 'chunk', max_mb: 25}, files_upload_chunk)},
    {req: 'DELETE /api/v1/files/upload/:upload_id', fn: files_upload_remove},
];

// POST /api/v1/files/upload/start (body)
// Body: { filename, total_chunks, total_size }
async function files_upload_start(req, res)
{
    const {filename, total_size} = req.body ?? {};
    const total_chunks = Number(req.body?.total_chunks);
    if (!filename || (typeof filename !== 'string') || !Number.isSafeInteger(total_chunks) || (total_chunks < 1)) {
        res.status(400).json({error: 'filename, and total_chunks as a whole number, are required'});
        return;
    }
    const upload_id = crypto.randomUUID();
    const chunks_dir = `${req.user_dir}/chunks/${upload_id}`;
    await fs_mkdirp(chunks_dir);
    await fs_write_json(`${chunks_dir}/meta.json`, {
        filename,
        total_chunks,
        total_size: Number(total_size || 0),
        user_uid: req.user_uid,
    });
    res.json({upload_id});
}

// POST /api/v1/files/upload/:upload_id/chunk/:chunk_index (body)
// Body: multipart with 'chunk' field
async function files_upload_chunk(req, res)
{
    if (!req.file) {
        res.status(400).json({error: 'No chunk provided'});
        return;
    }

    const upload = await find_upload(req);
    if (!upload) {
        res.status(404).json({error: 'Upload not found'});
        return;
    }

    const {chunks_dir, meta} = upload;
    const chunk_index = /^\d+$/.test(req.params.chunk_index) ? Number(req.params.chunk_index) : -1;
    if (chunk_index < 0 || chunk_index >= meta.total_chunks) {
        res.status(400).json({error: 'Invalid chunk index'});
        return;
    }

    await fs_rename(req.file.path, `${chunks_dir}/chunk_${chunk_index}`);

    const names = await fs_readdir(chunks_dir);
    res.json({received: names.filter(v => v.startsWith('chunk_')).length, total: meta.total_chunks});
}

// POST /api/v1/files/upload/:upload_id/assemble (body)
// Body: { note_uid, overwrite }
async function files_upload_assemble(req, res)
{
    const should_overwrite = ['1', 1, true].includes(req.body?.overwrite);
    if (!req.body?.note_uid) {
        res.status(400).json({error: 'note_uid is required'});
        return;
    }

    const upload = await find_upload(req);
    if (!upload) {
        res.status(404).json({error: 'Upload not found'});
        return;
    }

    const names = new Set(await fs_readdir(upload.chunks_dir));
    for (let i = 0; i < upload.meta.total_chunks; ++i) {
        if (!names.has(`chunk_${i}`)) {
            res.status(400).json({error: `Missing chunk ${i}`});
            return;
        }
    }

    await resolve_note_root_name(req.user_dir, req.body.note_uid); // the chunks stay for a request with the right one

    const {note_uid, files_root, file_path} = await assemble_upload(req, upload, should_overwrite);
    const lstat = await fs_lstat(file_path);
    const path = fs_path_safe_relative(files_root, file_path);
    if (should_overwrite) {
        await file_meta_cache.remove_file_meta_cache(`${req.user_dir}/notes.meta`, `${note_uid}/files/${path}`, `${req.user_dir}/thumbnails`);
    }
    await cache_api_notes_invalidate(req, note_uid);
    res.json(await note_file_item({user_dir: req.user_dir, note_uid, path, lstat}));
}

// The upload is used up by this, whatever comes of it. Under its new name no other request finds
// it: nobody makes a second file of its chunks meanwhile, or takes them away.
async function assemble_upload(req, {chunks_dir, meta}, should_overwrite)
{
    const dir = `${chunks_dir}.assembling`;
    await fs_rename(chunks_dir, dir);
    try {
        const file = {originalname: meta.filename, path: `${dir}/chunk_0`};
        for (let i = 1; i < meta.total_chunks; ++i) {
            const chunk_file = `${dir}/chunk_${i}`;
            await pipeline(fs.createReadStream(chunk_file), fs.createWriteStream(file.path, {flags: 'a'}));
            await fs_rm(chunk_file); // at once, for the disk may have no room for the file twice
        }
        // Once more, for that takes its time: a note deleted meanwhile must not come back.
        const note_uid = await resolve_note_root_name(req.user_dir, req.body.note_uid);
        const files_root = `${req.user_dir}/notes/${note_uid}/files`;
        const file_path = should_overwrite ? await fs_write_over_file(files_root, file) : await fs_write_unique_file(files_root, file);
        return {note_uid, files_root, file_path};
    }
    finally {
        await fs_rmrf(dir).catch(ignore);
    }
}

// DELETE /api/v1/files/upload/:upload_id
async function files_upload_remove(req, res)
{
    const upload = await find_upload(req);
    if (!upload) {
        res.status(404).json({error: 'Upload not found'});
        return;
    }
    await fs_rmrf(upload.chunks_dir);
    res.send();
}

// The upload a request names: {chunks_dir, meta}, or null.
async function find_upload(req)
{
    const chunks_dir = `${req.user_dir}/chunks/${req.params.upload_id}`;
    if (!UPLOAD_ID_PATTERN.test(req.params.upload_id)) {
        return null;
    }
    try {
        const meta = await fs_read_json(`${chunks_dir}/meta.json`);
        return (meta.user_uid === req.user_uid) ? {chunks_dir, meta} : null;
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return null;
        }
        throw error;
    }
}

module.exports = routes;
