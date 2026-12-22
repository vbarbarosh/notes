const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');

// The folder of a note: its uid, or the `<uid>-<name>` form of the same uid. A
// bare prefix must not resolve to a different, longer uid (finding S11).
//
// The answer is a name read from the user's own notes/. A uid from a request
// goes through here before it becomes a part of a path: `../../<user>/notes/…`
// is no name there, so it reaches nobody's files.
async function resolve_note_root_name(user_dir, note_uid)
{
    const names = await fs_readdir(`${user_dir}/notes`);
    const name = names.find(v => (v === note_uid) || v.startsWith(`${note_uid}-`));
    if (name) {
        return name;
    }
    throw Object.assign(new UserFriendlyError(`Not found ${note_uid}`), {status: 404});
}

module.exports = resolve_note_root_name;
