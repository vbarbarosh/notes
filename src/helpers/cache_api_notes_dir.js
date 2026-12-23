const CACHE_VERSION = 'v7';

// The folder with the copies of what the API says of someone's notes: the list
// in notes.json, each note in notes/, under the name of its folder.
function cache_api_notes_dir(req)
{
    return `${req.user_dir}/cache/api/${CACHE_VERSION}`;
}

module.exports = cache_api_notes_dir;
