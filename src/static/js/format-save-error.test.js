const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// format-save-error.js is a classic script: its function becomes a property of the context.
const page = vm.createContext({});
vm.runInContext(fs.readFileSync(`${__dirname}/format-save-error.js`, 'utf8'), page);

describe('format_save_error', function () {
    const items = [
        [{is_signed_out: true}, 'you are signed out, sign in in another tab'],
        [{status: 401}, 'you are signed out, sign in in another tab'],
        [new TypeError('Failed to fetch'), 'no connection to the server'],
        [new DOMException('signal timed out', 'TimeoutError'), 'the server does not answer'],
        [{status: 404}, 'the note is not there any more'],
        [{status: 404, reason: 'Not Found'}, 'the note is not there any more'],
        [{status: 413}, 'too big for the server (dir/a.txt)'],
        [{status: 413, reason: 'The file is larger than 50 MB'}, 'The file is larger than 50 MB (dir/a.txt)'],
        [{status: 507}, 'no room left on the server'],
        [{status: 507, reason: 'No room left on the disk of the server'}, 'no room left on the server'],
        [{status: 502}, 'the server failed (502)'],
        [{status: 500, reason: 'The server has no permission'}, 'The server has no permission (dir/a.txt)'],
        [{status: 409}, 'the server refused it (409)'],
    ];
    for (const [error, expected] of items) {
        it(expected, function () {
            assert.equal(page.format_save_error(error, 'dir/a.txt'), expected);
        });
    }
});
