// Sends a file whatever the folders above it are called. By itself Express has none (404) when a name
// on the path begins with a dot: `.env` in a note, or any file of an app that lies in `~/.local`.
function express_send_file(res, file_path)
{
    res.sendFile(file_path, {dotfiles: 'allow'});
}

module.exports = express_send_file;
