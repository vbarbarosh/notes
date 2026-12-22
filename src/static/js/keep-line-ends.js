// An editor gives a text back with \n after every line. Here each line gets the end it had before the
// change, and a line that is new gets the end of the first one.
function keep_line_ends(before, edited)
{
    if (!before.includes('\r')) {
        return edited;
    }
    const parts = before.split(/(\r\n?|\n)/); // a line, its end, a line, its end, …
    const lines = edited.split('\n');
    const shift = (parts.length + 1)/2 - lines.length;
    let below = 0; // how many lines are the same below the change
    while (below < lines.length && lines.at(-1 - below) === parts.at(-1 - 2*below)) {
        ++below;
    }
    let out = '';
    let end = '';
    for (const [i, line] of lines.entries()) {
        const from = (i < lines.length - below) ? i : i + shift;
        const own = (i === lines.length - 1) ? '' : parts[2*from + 1] || parts[1];
        end = (end === '\r' && line === '' && own === '\n') ? end : own; // \r and \n would be one end
        out += line + end;
    }
    return out;
}
