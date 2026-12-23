const cache_api_drop = require('./cache_api_drop');
const cache_api_notes_dir = require('./cache_api_notes_dir');

// To be called when the change is on the disk: what is read from then on is new.
async function cache_api_notes_invalidate(req, note_uid = null)
{
    const dir = cache_api_notes_dir(req);

    // The list is put together from the copies of the notes, so these go first.
    // They are keyed by the note root dir name (`<uid>` or `<uid>-<name>`),
    // while callers may pass just the uid prefix — the same semantics as
    // resolve_note_root_name.
    if (note_uid) {
        await cache_api_drop(`${dir}/notes`, note_uid);
    }
    await cache_api_drop(dir, 'notes.json');
}

module.exports = cache_api_notes_invalidate;
