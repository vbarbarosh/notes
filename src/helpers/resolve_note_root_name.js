const resolve_note = require('./resolve_note');

// The name of a note's folder in the user's notes/.
async function resolve_note_root_name(user_dir, note_uid)
{
    const {root_name} = await resolve_note(user_dir, note_uid);
    return root_name;
}

module.exports = resolve_note_root_name;
