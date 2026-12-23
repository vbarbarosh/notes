// As much as the server takes: the same as in src/routes/notes.js.
const NOTE_TEXT_MAX_MB = 1;

// Throws for a text that the server would refuse. Asked before the page shows the text as saved:
// it would draw all of it first, and stand still for seconds.
function check_note_text(body)
{
    if (is_note_text_too_long(body)) {
        throw new Error(`The text is longer than ${NOTE_TEXT_MAX_MB} MB: attach it as a file`);
    }
}

function is_note_text_too_long(body)
{
    return new Blob([body.trim()]).size > NOTE_TEXT_MAX_MB*1024*1024;
}
