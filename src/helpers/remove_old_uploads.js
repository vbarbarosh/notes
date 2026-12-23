const fs_lstat = require('@vbarbarosh/node-helpers/src/fs_lstat');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');
const fs_rmrf = require('@vbarbarosh/node-helpers/src/fs_rmrf');

const UPLOAD_KEPT_MS = 24*3600*1000;

// Removes what nobody finishes any more, a day after it last changed: the chunks of an upload that
// was broken off, by a closed tab or a lost line, and what was on its way when the server ended.
async function remove_old_uploads(data_dir)
{
    const user_dirs = [data_dir, ...await list_paths(`${data_dir}/users`)];
    for (const dir of user_dirs.flatMap(v => [`${v}/chunks`, `${v}/temp-uploads`])) {
        for (const path of await list_paths(dir)) {
            await remove_if_old(path);
        }
    }
}

async function remove_if_old(path)
{
    try {
        const {mtime} = await fs_lstat(path);
        if (Date.now() - mtime > UPLOAD_KEPT_MS) {
            await fs_rmrf(path);
            console.log(`[old_upload_removed] ${path} mtime=${mtime.toJSON()}`);
        }
    }
    catch (error) {
        if (error.code !== 'ENOENT') { // it was finished meanwhile
            console.error(`[old_upload_error] ${error.message}`);
        }
    }
}

// The paths of what is in a folder; none when there is no such folder.
async function list_paths(dir)
{
    try {
        const names = await fs_readdir(dir);
        return names.map(v => `${dir}/${v}`);
    }
    catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
            console.error(`[old_uploads_unread] ${error.message}`);
        }
        return [];
    }
}

module.exports = remove_old_uploads;
