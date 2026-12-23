const crypto = require('crypto');
const fs = require('fs');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_path_dirname = require('@vbarbarosh/node-helpers/src/fs_path_dirname');
const fs_read_json = require('@vbarbarosh/node-helpers/src/fs_read_json');
const fs_rename = require('@vbarbarosh/node-helpers/src/fs_rename');
const fs_rmf = require('@vbarbarosh/node-helpers/src/fs_rmf');

// Gives the copy of an answer that is kept in `file`, or builds the answer and
// keeps a copy of it.
//
// The copy is written into a draft, which is there before the build begins and
// becomes `file` at the end. A change drops the drafts as well (cache_api_drop):
// what was read while something changed may be old, so it is given, not kept.
async function cache_api(file, build)
{
    try {
        return await fs_read_json(file);
    }
    catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENAMETOOLONG' && !(error instanceof SyntaxError)) {
            throw error;
        }
    }

    const draft_file = `${file}.${crypto.randomUUID()}.tmp`;
    await log_error(make_draft(draft_file));
    try {
        const out = await build();
        await log_error(keep_draft(draft_file, file, out));
        return out;
    }
    finally {
        await log_error(fs_rmf(draft_file));
    }
}

async function make_draft(draft_file)
{
    await fs_mkdirp(fs_path_dirname(draft_file));
    await fs.promises.writeFile(draft_file, '', {flag: 'wx'});
}

// `r+` opens a file only while it is there: a dropped draft is not made again.
async function keep_draft(draft_file, file, value)
{
    try {
        await fs.promises.writeFile(draft_file, JSON.stringify(value, null, 4), {flag: 'r+'});
        await fs_rename(draft_file, file);
    }
    catch (error) {
        if (error.code !== 'ENOENT') {
            throw error;
        }
    }
}

// The answer is right without its copy: a full disk must not stop the reading.
// The longest names of notes leave no room for the end of a draft's name: such a
// note has no copy, which is no error.
async function log_error(promise)
{
    try {
        await promise;
    }
    catch (error) {
        if (error.code !== 'ENAMETOOLONG') {
            console.error(`[cache_api] ${error.message}`);
        }
    }
}

module.exports = cache_api;
