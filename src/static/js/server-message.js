// Why the server refused, in its own words, from the body of its answer: {error: '…'}, the same as
// text, or a plain text. A page, which a proxy may send in place of an answer, says nothing here.
function server_message(data)
{
    let value = data;
    try {
        value = JSON.parse(data);
    }
    catch {
        // Not a JSON text.
    }
    const text = value?.error ?? value;
    return (typeof text === 'string') && !/^\s*</.test(text) ? text.trim() : '';
}
