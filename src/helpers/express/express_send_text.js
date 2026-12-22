// `res.send` calls a string HTML. A text which repeats a part of the address
// would then run the tags of a crafted link on the app's own origin, so a text
// goes out as plain text.
function express_send_text(res, status, text)
{
    res.status(status).type('text/plain').send(text);
}

module.exports = express_send_text;
