const ffprobe = require('@vbarbarosh/ffmpeg-helpers/src/ffprobe');
const fs_lstat = require('@vbarbarosh/node-helpers/src/fs_lstat');
const fs_mime = require('./fs_mime');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_path_dirname = require('@vbarbarosh/node-helpers/src/fs_path_dirname');
const fs_path_safe_relative = require('./fs_path_safe_relative');
const fs_path_strict_resolve = require('./fs_path_strict_resolve');
const fs_read_json = require('@vbarbarosh/node-helpers/src/fs_read_json');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');
const fs_rmf_and_prune_empty_dirs = require('./fs_rmf_and_prune_empty_dirs');
const fs_rmrf = require('@vbarbarosh/node-helpers/src/fs_rmrf');
const fs_sha256 = require('./fs_sha256');
const fs_stat = require('@vbarbarosh/node-helpers/src/fs_stat');
const fs_write_json = require('@vbarbarosh/node-helpers/src/fs_write_json');
const json_stringify_stable = require('@vbarbarosh/node-helpers/src/json_stringify_stable');
const sharp = require('sharp');
const shell_json = require('@vbarbarosh/node-helpers/src/shell_json');

const CACHE_VERSION = 3;

async function file_meta_cache({notes_root, notes_meta_root, relative})
{
    const source_file = fs_path_strict_resolve(notes_root, relative);
    const meta_file = fs_path_strict_resolve(notes_meta_root, `${relative}.json`);
    const lstat = await fs_stat(source_file);

    if (!lstat.isFile()) {
        throw Object.assign(new Error('Not Found'), {status: 404});
    }

    const source = {
        size: lstat.size,
        mtime_ms: Math.floor(lstat.mtimeMs),
        relative: fs_path_safe_relative(notes_root, source_file),
    };
    const cached = await read_cached(meta_file, source);
    if (cached) {
        return cached;
    }

    const out = {
        cache_version: CACHE_VERSION,
        sha256: await fs_sha256(source_file),
        mime: await fs_mime(source_file),
        source,
    };

    switch (out.mime) {
    case 'video/mp4':
    case 'video/webm':
    case 'video/ogg':
    case 'video/matroska':
    case 'video/x-matroska':
    case 'video/quicktime':
        out.type = 'video';
        out.video = await shell_json(ffprobe(source_file));
        delete out.video.format.filename;
        break;
    case 'audio/mpeg':
    case 'audio/mp4':
    case 'audio/ogg':
        out.type = 'audio';
        out.audio = await shell_json(ffprobe(source_file));
        delete out.audio.format.filename;
        break;
    case 'image/svg+xml':
    case 'image/gif':
    case 'image/png':
    case 'image/jpeg':
        out.type = 'image';
        out.image = await sharp(source_file).metadata();
        break;
    }

    try {
        await fs_mkdirp(fs_path_dirname(meta_file));
        await fs_write_json(meta_file, out);
    }
    catch (error) {
        // The answer is right without its copy: a full disk must not hide the file.
        console.error(`[file_meta_cache] ${error.message}`);
    }

    return out;
}

async function remove_file_meta_cache(notes_meta_root, relative, notes_thumbnails_root = null)
{
    const meta_file = fs_path_strict_resolve(notes_meta_root, `${relative}.json`);

    await fs_rmf_and_prune_empty_dirs(notes_meta_root, meta_file);
    await remove_file_thumbnails(notes_thumbnails_root, relative);
}

async function remove_dir_meta_cache(notes_meta_root, note_uid, notes_thumbnails_root = null)
{
    const meta_dir = fs_path_strict_resolve(notes_meta_root, note_uid);

    await fs_rmrf(meta_dir);
    await remove_dir_thumbnails(notes_thumbnails_root, note_uid);
}

async function read_cached(meta_file, source)
{
    try {
        const meta = await fs_read_json(meta_file);
        if (json_stringify_stable(meta.source) !== json_stringify_stable(source)) {
            return null;
        }
        if (meta.cache_version !== CACHE_VERSION) {
            return null;
        }
        if (meta.source?.size !== source.size || meta.source?.mtime_ms !== source.mtime_ms) {
            return null;
        }
        if (typeof meta.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(meta.sha256)) {
            return null;
        }
        return meta;
    }
    catch {
        return null;
    }
}

async function remove_file_thumbnails(notes_thumbnails_root, relative)
{
    if (!notes_thumbnails_root) {
        return;
    }

    const size_roots = await find_thumbnail_size_roots(notes_thumbnails_root);
    await Promise.all(size_roots.map(async function (size_root) {
        const thumbnail_file = fs_path_strict_resolve(size_root, `notes/${relative}`);
        await fs_rmf_and_prune_empty_dirs(size_root, thumbnail_file);
    }));
}

async function remove_dir_thumbnails(notes_thumbnails_root, note_uid)
{
    if (!notes_thumbnails_root) {
        return;
    }

    const size_roots = await find_thumbnail_size_roots(notes_thumbnails_root);
    await Promise.all(size_roots.map(async function (size_root) {
        const note_thumbnail_dir = fs_path_strict_resolve(size_root, `notes/${note_uid}`);
        await fs_rmrf(note_thumbnail_dir);
    }));
}

async function find_thumbnail_size_roots(notes_thumbnails_root)
{
    const out = [];

    await visit(notes_thumbnails_root);
    return out;

    async function visit(current) {
        let names;
        try {
            names = await fs_readdir(current);
        }
        catch {
            return;
        }

        const dirs = (await Promise.all(names.map(async function (name) {
            const child = fs_path_strict_resolve(current, name);
            try {
                return (await fs_lstat(child)).isDirectory() ? {name, path: child} : null;
            }
            catch (error) {
                if (error.code === 'ENOENT') {
                    return null;
                }
                throw error;
            }
        }))).filter(Boolean);

        if (dirs.some(v => v.name === 'notes')) {
            out.push(current);
            return;
        }

        await Promise.all(dirs.map(v => visit(v.path)));
    }
}

module.exports = file_meta_cache;
module.exports.remove_file_meta_cache = remove_file_meta_cache;
module.exports.remove_dir_meta_cache = remove_dir_meta_cache;
