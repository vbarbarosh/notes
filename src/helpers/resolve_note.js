const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const cache_api_notes_invalidate = require('./cache_api_notes_invalidate');
const compute_note_uids = require('./compute_note_uids');
const fs_exists = require('@vbarbarosh/node-helpers/src/fs_exists');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');

// The note with this uid, or with this name of its folder: {uid, root_name}. A
// bare prefix must not resolve to a different, longer uid (finding S11).
//
// `root_name` is a name read from the user's own notes/. A uid from a request
// goes through here before it becomes a part of a path: `../../<user>/notes/…`
// is no name there, so it reaches nobody's files.
async function resolve_note(user_dir, note_uid)
{
    const [short_uid] = String(note_uid).split('-'); // the body of a request may hold anything
    const notes_root = `${user_dir}/notes`;
    const names = await fs_exists(notes_root) ? await fs_readdir(notes_root) : []; // a new user has no folder yet
    // A hidden folder, such as .git, is no note: the list leaves it out as well.
    const root_names = names.filter(v => !v.startsWith('.') && (v.split('-')[0] === short_uid));
    for (const [root_name, uid] of compute_note_uids(root_names)) {
        if ((uid === note_uid) || (root_name === note_uid)) {
            return {uid, root_name};
        }
    }

    if (root_names.length && (note_uid === short_uid)) {
        // Whoever asks has a list from before there were several.
        await cache_api_notes_invalidate({user_dir});
        throw new UserFriendlyError(`Several notes have the uid ${note_uid}: ${root_names.toSorted().join(', ')}`);
    }
    throw Object.assign(new UserFriendlyError(`Note not found: ${note_uid}`), {status: 404});
}

module.exports = resolve_note;
