const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// autosize.js is a classic script: the directive is made here without a page.
describe('v-autosize', function () {
    it('measures a field anew when its text or its width is another one', async function () {
        const measured = [];
        let directive;
        const page = vm.createContext({
            Vue: {nextTick: async function () {}},
            app: {directive: (name, options) => directive = options},
            autosize: Object.assign(function () {}, {update: v => measured.push(`${v.value} ${v.clientWidth}`)}),
            html: function () {},
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/autosize.js`, 'utf8'), page);
        const field = {clientWidth: 400, value: 'one'};
        await directive.mounted(field);
        directive.updated(field); // the mouse has passed over the card
        assert.deepEqual(measured, ['one 400']);
        field.value = 'two';
        directive.updated(field);
        field.clientWidth = 300;
        directive.updated(field);
        assert.deepEqual(measured, ['one 400', 'two 400', 'two 300']);
    });
});
