const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// utils.js is a classic script: its functions become properties of the context.
const page = vm.createContext({document: {}, localStorage: {}, window: {}});
vm.runInContext(fs.readFileSync(`${__dirname}/utils.js`, 'utf8'), page);

describe('note_label', function () {
    it('gives the first line without the marks of a title', function () {
        assert.equal(page.note_label('\n## Trip to Rome \n\nPassports'), '“Trip to Rome”');
        assert.equal(page.note_label('#travel to Rome'), '“#travel to Rome”');
        assert.equal(page.note_label('x'.repeat(60)), `“${'x'.repeat(60)}”`);
        assert.equal(page.note_label('x'.repeat(61)), `“${'x'.repeat(60)}…”`);
    });
    it('names a note that has no text', function () {
        assert.equal(page.note_label(''), 'a note without text');
        assert.equal(page.note_label(null), 'a note without text');
    });
});
