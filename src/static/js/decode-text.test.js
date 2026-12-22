const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// decode-text.js is a classic script: its function becomes a property of the context.
const page = vm.createContext({TextDecoder});
vm.runInContext(fs.readFileSync(`${__dirname}/decode-text.js`, 'utf8'), page);

describe('decode_text', function () {
    const items = [
        ['an empty file', '', '', 'utf-8', {is_exact: true}],
        ['UTF-8', Buffer.from('Привет, café\r\n'), 'Привет, café\r\n', 'utf-8', {is_exact: true}],
        ['UTF-8 with a mark', 'efbbbf61', 'a', 'utf-8', {is_exact: true, has_bom: true}],
        ['UTF-8 that is cut in the middle of a letter', Buffer.from('ok, Привет').subarray(0, -1), 'ok, Приве\uFFFD', 'utf-8'],
        ['UTF-16 with a mark', 'fffe1f044000', 'П@', 'utf-16le'],
        ['UTF-16 with a mark, the other way round', 'feff041f0040', 'П@', 'utf-16be'],
        ['windows-1251', 'cff0e8e2e5f22c20ece8f0', 'Привет, мир', 'windows-1251'],
        ['windows-1251 with one short word', '7965732f6e6f3a20c4e0', 'yes/no: Да', 'windows-1251'],
        ['windows-1252', '636166e9202d206372e86d65', 'café - crème', 'windows-1252'],
        ['windows-1252 with many accents in a word', 'f3fee667696c65677420ed2067e672', 'óþægilegt í gær', 'windows-1252'],
        ['windows-1252 with a word of one letter', '496c20676174746f20e8206e65726f', 'Il gatto è nero', 'windows-1252'],
    ];
    for (const [name, hex, text, encoding, more] of items) {
        it(name, function () {
            const bytes = Buffer.isBuffer(hex) ? hex : Buffer.from(hex, 'hex');
            assert.deepEqual({...page.decode_text(new Uint8Array(bytes))}, {text, encoding, has_bom: false, is_exact: false, ...more});
        });
    }
    it('says null of what is no text', function () {
        const items = ['89504e470d0a1a0a0000000d', '504b03041400060008000000ff', 'fffe00d800d8', 'ff00'];
        for (const item of items) {
            assert.equal(page.decode_text(new Uint8Array(Buffer.from(item, 'hex'))), null, item);
        }
    });
});
