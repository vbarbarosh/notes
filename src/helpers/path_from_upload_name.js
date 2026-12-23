const path = require('path');

// A disk takes a name of 255 bytes. The rest is for what is added to it: the `_2` of a second file
// with this name, and what is kept for the file under a name made from it, as `<name>.bookmarks.json`.
const NAME_MAX_BYTES = 240;
// A longer one is no extension: the name only has a dot in it.
const EXT_MAX_BYTES = 20;

// The path of an uploaded file inside its note, made from the name that was sent
// with it. What the API could not read back later is changed here.
function path_from_upload_name(upload_name)
{
    const names = upload_name.replace(/\0/g, '').replace(/\\/g, '_').split('/').map(shorten_name);
    // `..` would lead out of the note. Every other name stays whole, with the dot of `.env`.
    return names.filter(v => !['', '.', '..'].includes(v)).join('/') || 'file';
}

// The end is cut off, and the extension stays.
function shorten_name(name)
{
    if (Buffer.byteLength(name) <= NAME_MAX_BYTES) {
        return name;
    }
    const ext = path.extname(name);
    const ext_bytes = Buffer.byteLength(ext);
    if (ext_bytes > EXT_MAX_BYTES) {
        return cut_bytes(name, NAME_MAX_BYTES);
    }
    return `${cut_bytes(path.basename(name, ext), NAME_MAX_BYTES - ext_bytes)}${ext}`;
}

// A letter of which only a part fits reads as U+FFFD: it goes too.
function cut_bytes(value, max_bytes)
{
    return Buffer.from(value).subarray(0, max_bytes).toString('utf8').replace(/\uFFFD+$/, '');
}

module.exports = path_from_upload_name;
