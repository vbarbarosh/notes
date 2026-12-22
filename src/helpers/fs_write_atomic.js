const crypto = require('crypto');
const fs = require('fs');
const fs_path_dirname = require('@vbarbarosh/node-helpers/src/fs_path_dirname');
const fs_path_resolve = require('@vbarbarosh/node-helpers/src/fs_path_resolve');
const fs_rename = require('@vbarbarosh/node-helpers/src/fs_rename');
const fs_rmf = require('@vbarbarosh/node-helpers/src/fs_rmf');
const ignore = require('@vbarbarosh/node-helpers/src/ignore');

// Replaces a file in one step: a reader sees the old content or the new one,
// never a part, and a write that fails (a full disk) leaves the old content.
async function fs_write_atomic(file, data, options)
{
    const target = await fs.promises.realpath(file).catch(() => file);
    const stat = await fs.promises.stat(target).catch(() => null);
    const dir = fs_path_dirname(target);
    // Not made from the name of `file`, which may already be as long as a name can be
    const temp_file = fs_path_resolve(dir, `.${crypto.randomUUID()}.tmp`);

    try {
        await write_synced(temp_file, data, options, stat);
        await fs_rename(temp_file, target);
    }
    catch (error) {
        await fs_rmf(temp_file).catch(ignore);
        throw error;
    }
    await sync_dir(dir);
}

// The permissions come before the data: a private file is never readable to
// others, not even under its temporary name. `stat` is null for a new file.
async function write_synced(file, data, options, stat)
{
    const mode = stat ? stat.mode & 0o777 : options?.mode;
    const handle = await fs.promises.open(file, 'wx', mode);
    try {
        if (stat) {
            // Best effort: gives back what the umask took, some volumes have no permissions.
            await handle.chmod(mode).catch(ignore);
        }
        await handle.writeFile(data, options);
        await handle.sync();
    }
    finally {
        await handle.close();
    }
}

// Best effort: some platforms and file systems do not sync a directory.
async function sync_dir(dir)
{
    try {
        const handle = await fs.promises.open(dir);
        try {
            await handle.sync();
        }
        finally {
            await handle.close();
        }
    }
    catch {
    }
}

module.exports = fs_write_atomic;
