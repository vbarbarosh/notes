const fs_exists = require('@vbarbarosh/node-helpers/src/fs_exists');
const fs_path_strict_resolve = require('./fs_path_strict_resolve');
const resolve_note_root_name = require('./resolve_note_root_name');

// The path of a file under notes/, from the one in an address: that begins with the uid of the
// note, while its folder may have a name after the uid.
async function resolve_note_path(user_dir, path)
{
    const [note_uid = '', ...names] = path.split('/').filter(Boolean); // `a//b` leads where `a/b` does
    // Most folders have no name: the list of all of them is not needed for each picture.
    const root_name = await is_root_name(user_dir, note_uid) ? note_uid : await resolve_note_root_name(user_dir, note_uid);
    return [root_name, ...names].join('/');
}

// A hidden folder is no note: see resolve_note.
async function is_root_name(user_dir, name)
{
    return /^[^.]/.test(name) && fs_exists(fs_path_strict_resolve(`${user_dir}/notes`, name));
}

module.exports = resolve_note_path;
