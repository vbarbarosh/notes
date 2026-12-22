// The path of an uploaded file inside its note, made from the name that was sent
// with it. What the API could not read back later is changed here.
function path_from_upload_name(upload_name)
{
    return upload_name.replace(/\0/g, '').replace(/\\/g, '_');
}

module.exports = path_from_upload_name;
