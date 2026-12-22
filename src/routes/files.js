const cache_api_notes_invalidate = require('../helpers/cache_api_notes_invalidate');
const crypto = require('crypto');
const file_meta_cache = require('../helpers/file_meta_cache');
const fs = require('fs');
const fs_exists = require('@vbarbarosh/node-helpers/src/fs_exists');
const fs_lstat = require('@vbarbarosh/node-helpers/src/fs_lstat');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_path_safe_relative = require('../helpers/fs_path_safe_relative');
const fs_write_over_file = require('../helpers/fs_write_over_file');
const fs_write_unique_file = require('../helpers/fs_write_unique_file');
const multer = require('multer');
const note_file_item = require('../helpers/note_file_item');
const path = require('path');
const resolve_note_root_name = require('../helpers/resolve_note_root_name');

// An id becomes a part of a path, so only one of the shape files_upload_start
// gives is looked up.
const UPLOAD_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const chunk_upload = multer({
    storage: multer.diskStorage({
        destination: function (req, file, callback) {
            const dir = `${req.user_dir}/temp-uploads`;
            fs_mkdirp(dir).then(() => callback(null, dir), callback);
        },
    }),
    defParamCharset: 'utf8',
    limits: {fileSize: 25*1024*1024},
});

const routes = [
    {req: 'POST /api/v1/files/upload/start', fn: files_upload_start},
    {req: 'POST /api/v1/files/upload/:upload_id/assemble', fn: files_upload_assemble},
    {req: 'POST /api/v1/files/upload/:upload_id/chunk/:chunk_index', fn: [chunk_upload.single('chunk'), files_upload_chunk]},
];

// POST /api/v1/files/upload/start (body)
// Body: { filename, total_chunks, total_size }
async function files_upload_start(req, res)
{
    const {filename, total_chunks, total_size} = req.body;
    if (!filename || !total_chunks) {
        res.status(400).json({error: 'filename and total_chunks are required'});
        return;
    }
    const upload_id = crypto.randomUUID();
    const chunks_dir = path.join(req.user_dir, 'chunks', upload_id);
    await fs_mkdirp(chunks_dir);
    const meta = {
        filename,
        total_chunks: Number(total_chunks),
        total_size: Number(total_size || 0),
        user_uid: req.user_uid,
    };
    fs.writeFileSync(path.join(chunks_dir, 'meta.json'), JSON.stringify(meta));
    res.json({upload_id});
}

// POST /api/v1/files/upload/:upload_id/chunk/:chunk_index (body)
// Body: multipart with 'chunk' field
async function files_upload_chunk(req, res)
{
    const upload_id = req.params.upload_id;
    const chunk_index = Number(req.params.chunk_index);
    const chunk = req.file;

    if (!chunk) {
        res.status(400).json({error: 'No chunk provided'});
        return;
    }

    const chunks_dir = path.join(req.user_dir, 'chunks', upload_id);
    if (!UPLOAD_ID_PATTERN.test(upload_id) || !await fs_exists(chunks_dir)) {
        fs.unlinkSync(chunk.path);
        res.status(404).json({error: 'Upload not found'});
        return;
    }

    const meta = JSON.parse(fs.readFileSync(path.join(chunks_dir, 'meta.json'), 'utf8'));
    if (meta.user_uid !== req.user_uid) {
        fs.unlinkSync(chunk.path);
        res.status(403).json({error: 'Forbidden'});
        return;
    }

    if (chunk_index < 0 || chunk_index >= meta.total_chunks) {
        fs.unlinkSync(chunk.path);
        res.status(400).json({error: 'Invalid chunk index'});
        return;
    }

    fs.renameSync(chunk.path, path.join(chunks_dir, `chunk_${chunk_index}`));

    const received = fs.readdirSync(chunks_dir).filter(v => v.startsWith('chunk_')).length;
    res.json({received, total: meta.total_chunks});
}

// POST /api/v1/files/upload/:upload_id/assemble (body)
// Body: { note_uid, overwrite }
async function files_upload_assemble(req, res)
{
    const upload_id = req.params.upload_id;
    const {overwrite} = req.body;

    if (!req.body.note_uid) {
        res.status(400).json({error: 'note_uid is required'});
        return;
    }

    const chunks_dir = path.join(req.user_dir, 'chunks', upload_id);
    if (!UPLOAD_ID_PATTERN.test(upload_id) || !await fs_exists(chunks_dir)) {
        res.status(404).json({error: 'Upload not found'});
        return;
    }

    const meta = JSON.parse(fs.readFileSync(path.join(chunks_dir, 'meta.json'), 'utf8'));
    if (meta.user_uid !== req.user_uid) {
        res.status(403).json({error: 'Forbidden'});
        return;
    }

    for (let i = 0; i < meta.total_chunks; i++) {
        if (!fs.existsSync(path.join(chunks_dir, `chunk_${i}`))) {
            res.status(400).json({ error: `Missing chunk ${i}` });
            return;
        }
    }

    const temp_path = path.join(req.user_dir, 'temp-uploads', `${upload_id}_assembled`);
    await fs_mkdirp(path.dirname(temp_path));
    const out_stream = fs.createWriteStream(temp_path);
    for (let i = 0; i < meta.total_chunks; i++) {
        await new Promise(function (resolve, reject) {
            const src = fs.createReadStream(path.join(chunks_dir, `chunk_${i}`));
            src.pipe(out_stream, {end: false});
            src.on('end', resolve);
            src.on('error', reject);
        });
    }
    await new Promise(function (resolve, reject) {
        out_stream.end(function (error) {
            if (error) {
                reject(error);
            }
            else {
                resolve();
            }
        });
    });

    let note_uid;
    try {
        note_uid = await resolve_note_root_name(req.user_dir, req.body.note_uid);
    }
    catch (error) {
        fs.unlinkSync(temp_path);
        throw error;
    }

    const files_root = path.resolve(req.user_dir, 'notes', note_uid, 'files');
    const fake_file = {originalname: meta.filename, path: temp_path};
    const should_overwrite = overwrite === '1' || overwrite === 1 || overwrite === true;

    const file_path = should_overwrite
        ? await fs_write_over_file(files_root, fake_file)
        : await fs_write_unique_file(files_root, fake_file);

    fs.rmSync(chunks_dir, {recursive: true});

    const lstat = await fs_lstat(file_path);
    const rel = fs_path_safe_relative(files_root, file_path);
    if (should_overwrite) {
        const meta_root = path.resolve(req.user_dir, 'notes.meta');
        await file_meta_cache.remove_file_meta_cache(meta_root, `${note_uid}/files/${rel}`, path.resolve(req.user_dir, 'thumbnails'));
    }
    await cache_api_notes_invalidate(req, note_uid);
    res.json(await note_file_item({user_dir: req.user_dir, note_uid, path: rel, lstat}));
}

module.exports = routes;
