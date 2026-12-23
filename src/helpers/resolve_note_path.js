const fs_exists = require('@vbarbarosh/node-helpers/src/fs_exists');
const fs_path_safe_resolve = require('./fs_path_safe_resolve');
const resolve_note_root_name = require('./resolve_note_root_name');

// The path of a file under notes/, from the one in an address: that begins with the uid of the
// note, while its folder may have a name after the uid.
async function resolve_note_path(user_dir, path)
{
    const [note_uid, ...names] = path.split('/');
    // Most folders have no name: the list of all of them is not needed for each picture.
    if (await fs_exists(fs_path_safe_resolve(`${user_dir}/notes`, note_uid))) {
        return path;
    }
    return [await resolve_note_root_name(user_dir, note_uid), ...names].join('/');
}

module.exports = resolve_note_path;
