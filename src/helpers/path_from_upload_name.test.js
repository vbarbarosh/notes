const assert = require('assert');
const path_from_upload_name = require('./path_from_upload_name');

const items = [
    ['image.png', 'image.png'],
    ['docs/hello world.txt', 'docs/hello world.txt'],
    ['.gitignore', '.gitignore'],
    ['project/.env', 'project/.env'],
    ['...and more.txt', '...and more.txt'],
    ['.../..a', '.../..a'],

    // Names that could not be stored or read back
    ['folder\\file.txt', 'folder_file.txt'],
    ['a\0b.txt', 'ab.txt'],
    ['', 'file'],
    ['..', 'file'],
    ['./..', 'file'],

    // Names that lead out of the note
    ['../../etc/passwd', 'etc/passwd'],
    ['/etc/passwd', 'etc/passwd'],
    ['a/../../b', 'a/b'],
    ['./a//b/', 'a/b'],
    ['.\0./b', 'b'],
    [`..${'\uFFFD'.repeat(100)}/b`, 'b'], // cut, it would be `..`

    // 240 bytes and not one more: whole letters, with the extension
    [`${'a'.repeat(236)}.pdf`, `${'a'.repeat(236)}.pdf`],
    [`${'a'.repeat(237)}.pdf`, `${'a'.repeat(236)}.pdf`],
    [`${'ж'.repeat(200)}.pdf`, `${'ж'.repeat(118)}.pdf`],
    [`${'ж'.repeat(200)}.jpeg`, `${'ж'.repeat(117)}.jpeg`],
    [`${'😀'.repeat(100)}.png`, `${'😀'.repeat(59)}.png`],
    [`.${'a'.repeat(300)}`, `.${'a'.repeat(239)}`],
    [`a.${'b'.repeat(300)}`, `a.${'b'.repeat(238)}`],
    [`${'a'.repeat(300)}/${'b'.repeat(300)}/c.txt`, `${'a'.repeat(240)}/${'b'.repeat(240)}/c.txt`],
];

describe('path_from_upload_name', function () {
    for (const [name, expected] of items) {
        it(`${JSON.stringify(shorten(name))} → ${shorten(expected)}`, function () {
            assert.equal(path_from_upload_name(name), expected);
        });
    }
});

// For a title: a run of one letter as its count.
function shorten(name)
{
    return name.replace(/(.)\1{9,}/gu, (match, letter) => `${letter}×${Array.from(match).length}`);
}
