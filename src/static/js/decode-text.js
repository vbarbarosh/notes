// The bytes of a file as a text, or null when they are none: {text, encoding, has_bom, is_exact}.
// A page writes UTF-8 and no other encoding, so only an exact text can be saved as it was.
function decode_text(bytes)
{
    const encoding = begins_with(0xFF, 0xFE) ? 'utf-16le' : begins_with(0xFE, 0xFF) ? 'utf-16be' : 'utf-8';
    try {
        const text = new TextDecoder(encoding, {fatal: true}).decode(bytes);
        return {text, encoding, has_bom: begins_with(0xEF, 0xBB, 0xBF), is_exact: encoding === 'utf-8'};
    }
    catch {
        // Some byte is not of this encoding.
    }
    if (bytes.some(v => (v < 32) && ![9, 10, 12, 13, 27].includes(v))) {
        return null;
    }
    // It may be in UTF-8 but for a few bytes, as a log is that was cut in the middle of a letter.
    const loose = inexact('utf-8');
    if (count(loose.text, /[^\x00-\x7F\uFFFD]/g) > count(loose.text, /\uFFFD/g)) {
        return loose;
    }
    // A Cyrillic word has no Latin letter in it, and a Western one has an accent on a letter or two.
    const western = inexact('windows-1252');
    const words = western.text.match(/[a-z\u00C0-\u00FF]{2,}/gi) || [];
    const letters = words.filter(v => /[\u00C0-\u00FF]/.test(v)).join('');
    return (count(letters, /[\u00C0-\u00FF]/g) > letters.length*3/4) ? inexact('windows-1251') : western;

    function inexact(encoding)
    {
        return {text: new TextDecoder(encoding).decode(bytes), encoding, has_bom: false, is_exact: false};
    }

    function begins_with(...values)
    {
        return values.every((v, i) => bytes[i] === v);
    }

    function count(text, pattern)
    {
        return text.match(pattern)?.length || 0;
    }
}
