const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// server-message.js is a classic script: its function becomes a property of the context.
const page = vm.createContext({});
vm.runInContext(fs.readFileSync(`${__dirname}/server-message.js`, 'utf8'), page);

describe('server_message', function () {
    const items = [
        [{error: 'The text is too long'}, 'The text is too long'],
        ['{"error":"The text is too long"}', 'The text is too long'],
        ['Not Found', 'Not Found'],
        ['  File Not Found\n', 'File Not Found'],
        ['', ''],
        [null, ''],
        [undefined, ''],
        ['{}', ''],
        ['null', ''],
        ['[1, 2]', ''],
        ['5', ''],
        [{error: {code: 5}}, ''],
        ['<!DOCTYPE html><title>Sign in</title>', ''],
        ['\n <html>Bad gateway</html>', ''],
    ];
    for (const [data, expected] of items) {
        it(`${JSON.stringify(data)} → ${JSON.stringify(expected)}`, function () {
            assert.equal(page.server_message(data), expected);
        });
    }
});
