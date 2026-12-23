const crypto = require('crypto');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_path_dirname = require('@vbarbarosh/node-helpers/src/fs_path_dirname');
const fs_readdir = require('@vbarbarosh/node-helpers/src/fs_readdir');
const fs_rename = require('@vbarbarosh/node-helpers/src/fs_rename');
const fs_rmf = require('@vbarbarosh/node-helpers/src/fs_rmf');
const fs_rmrf = require('@vbarbarosh/node-helpers/src/fs_rmrf');
const sharp = require('sharp');

// Makes the thumbnail of a picture, in a folder which is there for that picture alone. Another request
// may look for it meanwhile, so it gets its name when it is whole. Of a damaged picture it shows what
// can be read.
async function make_thumbnail({source_file, thumbnail_file, format, size})
{
    const dir = fs_path_dirname(thumbnail_file);
    const temp_file = `${dir}/${crypto.randomUUID()}.tmp`;

    await fs_mkdirp(dir);
    try {
        const image = sharp(source_file, {failOn: 'none'});
        if (format !== 'webp') {
            image.autoOrient(); // the way the camera was held; a browser does the same, but not with a WebP
        }
        await image.resize({width: size, fit: 'inside', withoutEnlargement: true}).toFormat(format).toFile(temp_file);
        await fs_rename(temp_file, thumbnail_file);
    }
    finally {
        await fs_rmf(temp_file);
    }
    await remove_others(dir, thumbnail_file);
}

// What was made of the picture before it changed: a script may draw a chart anew every hour. A draft
// is of another request, which is still at it.
async function remove_others(dir, thumbnail_file)
{
    for (const name of await fs_readdir(dir)) {
        const file = `${dir}/${name}`;
        if (file !== thumbnail_file && !name.endsWith('.tmp')) {
            await fs_rmrf(file);
        }
    }
}

module.exports = make_thumbnail;
