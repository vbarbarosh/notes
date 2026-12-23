const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_move_excl = require('./fs_move_excl');
const fs_path_strict_resolve = require('./fs_path_strict_resolve');
const fs_write = require('@vbarbarosh/node-helpers/src/fs_write');
const path = require('path');
const path_from_upload_name = require('./path_from_upload_name');

async function fs_write_unique_file(root, file)
{
    if (file.buffer) {
        return fs_write_unique_file_buf(root, file.originalname, file.buffer);
    }
    return fs_write_unique_file_disk(root, file.originalname, file.path);
}

// {
//   fieldname: 'file',
//   originalname: 'NHWadv_SB.pdf',
//   encoding: '7bit',
//   mimetype: 'application/pdf',
//   destination: '/data/temp-uploads',
//   filename: '86974d9cb1261d0477e12f55f37666fc',
//   path: '/data/temp-uploads/86974d9cb1261d0477e12f55f37666fc',
//   size: 41780903
// }
async function fs_write_unique_file_disk(root, relative, uploaded_file)
{
    return with_unique_path(root, relative, v => fs_move_excl(uploaded_file, v));
}

async function fs_write_unique_file_buf(root, relative, buffer)
{
    return with_unique_path(root, relative, v => fs_write(v, buffer, {flag: 'wx'}));
}

// Tries one name after another until `write`, which fails on a taken name,
// succeeds. Asking first whether a name is free would let two uploads of the
// same name both find it free, and the second would replace the first.
async function with_unique_path(root, relative, write)
{
    const file_path = fs_path_strict_resolve(root, path_from_upload_name(relative));
    const parsed = path.parse(file_path);

    await fs_mkdirp(parsed.dir);

    for (let i = 0; ; ++i) {
        const candidate = path.join(parsed.dir, unique_basename(parsed, i));
        try {
            await write(candidate);
            return candidate;
        }
        catch (error) {
            if (error.code === 'EEXIST') {
                continue;
            }
            throw error;
        }
    }
}

function unique_basename(parsed, attempt)
{
    if (!attempt) {
        return parsed.base;
    }

    const n = attempt + 1;
    if (parsed.name.includes(' ')) {
        return `${parsed.name} (${n})${parsed.ext}`;
    }

    const i1 = parsed.name.indexOf('_');
    const i2 = parsed.name.indexOf('-');
    if (i1 === -1 && i2 === -1) {
        return `${parsed.name}_${n}${parsed.ext}`;
    }

    const sep = i1 === -1 ? '-' : i2 === -1 ? '_' : i1 < i2 ? '_' : '-';
    return `${parsed.name}${sep}${n}${parsed.ext}`;
}

module.exports = fs_write_unique_file;
