const cache_api = require('./cache_api');
const cache_api_notes_dir = require('./cache_api_notes_dir');
const fs_path_safe_resolve = require('./fs_path_safe_resolve');

function cache_api_notes(req, note_uid, build)
{
    return cache_api(cache_api_notes_path(req, note_uid), build);
}

function cache_api_notes_path(req, note_uid)
{
    const dir = cache_api_notes_dir(req);
    return note_uid ? fs_path_safe_resolve(`${dir}/notes`, `${note_uid}.json`) : `${dir}/notes.json`;
}

module.exports = cache_api_notes;
