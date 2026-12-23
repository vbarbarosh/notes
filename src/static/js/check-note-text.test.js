const assert = require('assert');
const fs = require('fs');
const notes = require('../../routes/notes');
const test_server = require('../../helpers/test_server');
const vm = require('vm');

const MB = 1024*1024;

// check-note-text.js is a classic script: its function becomes a property of the context.
const page = vm.createContext({Blob});
vm.runInContext(fs.readFileSync(`${__dirname}/check-note-text.js`, 'utf8'), page);

describe('check_note_text', function () {
    let app;

    before(async () => app = await test_server(notes));
    after(() => app.close());

    // The page and the server have the limit each for itself.
    const items = [
        ['an empty text', '', true],
        ['1 MB', 'a'.repeat(MB), true],
        ['1 MB, and a letter', 'a'.repeat(MB + 1), false],
        ['1 MB in letters of two bytes', 'ж'.repeat(MB/2), true],
        ['1 MB in letters of two bytes, and one more', 'ж'.repeat(MB/2 + 1), false],
        ['1 MB with spaces around it', `\n  ${'a'.repeat(MB)}\n\n`, true],
    ];
    for (const [name, body, is_taken] of items) {
        it(`${is_taken ? 'lets through' : 'refuses'} what the server ${is_taken ? 'takes' : 'refuses, in the same words'}: ${name}`, async function () {
            const response = await fetch(`${app.base_url}/api/v1/notes`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({body})});
            assert.equal(response.ok, is_taken);
            if (is_taken) {
                page.check_note_text(body);
                return;
            }
            const {error} = await response.json();
            assert.throws(() => page.check_note_text(body), {message: error});
        });
    }
});
