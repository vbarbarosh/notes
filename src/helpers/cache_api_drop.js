const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');
const fs_rmf = require('@vbarbarosh/node-helpers/src/fs_rmf');

// Removes the copies of cache_api whose names begin with the prefix, and the
// drafts of those that are being made. The drafts go first: until it is gone, a
// draft may still become a copy. A draft made since then reads what is new.
//
// The copies are looked for once the drafts are gone, in a listing of their own.
// A big folder is listed in parts, and a draft that becomes a copy meanwhile may
// be in none of them, under neither name.
async function cache_api_drop(dir, prefix)
{
    await remove_all(dir, v => v.startsWith(prefix) && v.endsWith('.tmp'));
    await remove_all(dir, v => v.startsWith(prefix) && !v.endsWith('.tmp'));
}

async function remove_all(dir, is_wanted)
{
    const names = (await readdir_or_empty(dir)).filter(is_wanted);
    await Promise.all(names.map(v => fs_rmf(`${dir}/${v}`)));
}

async function readdir_or_empty(dir)
{
    try {
        return await fs_readdir(dir);
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }
}

module.exports = cache_api_drop;
