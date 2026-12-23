// The path of an uploaded file inside its note, made from the name that was sent
// with it. What the API could not read back later is changed here.
function path_from_upload_name(upload_name)
{
    const path = upload_name.replace(/\0/g, '').replace(/\\/g, '_');
    return /[^./]/.test(path) ? path : 'file'; // dots lead nowhere: `..` would be a file beside files/
}

module.exports = path_from_upload_name;
