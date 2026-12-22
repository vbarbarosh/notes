const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// keep-line-ends.js is a classic script: its function becomes a property of the context.
const page = vm.createContext({});
vm.runInContext(fs.readFileSync(`${__dirname}/keep-line-ends.js`, 'utf8'), page);

describe('keep_line_ends', function () {
    const items = [
        ['a line is changed', 'a\r\nb\r\nc', 'a\nbX\nc', 'a\r\nbX\r\nc'],
        ['a line is added', 'a\r\nb\r\nc', 'a\nb\nnew\nc', 'a\r\nb\r\nnew\r\nc'],
        ['a line is added at the end', 'a\r\nb', 'a\nb\nc', 'a\r\nb\r\nc'],
        ['a line is taken out', 'a\r\nb\r\nc', 'a\nc', 'a\r\nc'],
        ['all is taken out', 'a\r\nb\r\n', '', ''],
        ['nothing is changed', '\r\na\r\n\r\n', '\na\n\n', '\r\na\r\n\r\n'],
        ['the ends are of several kinds', 'a\r\nb\nc\rd\ne', 'a\nb\ncX\nd\ne', 'a\r\nb\ncX\rd\ne'],
        ['a line is emptied between \\r and \\n', 'a\rb\nc', 'a\n\nc', 'a\r\rc'],
        ['the text has \\n alone', 'a\nb', 'a\nb\nc', 'a\nb\nc'],
        ['the text had one line', 'a', 'a\nb', 'a\nb'],
    ];
    for (const [name, before, edited, expected] of items) {
        it(name, function () {
            assert.equal(page.keep_line_ends(before, edited), expected);
        });
    }
});
