const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// failures-panel.js is a classic script, as is what it uses: their functions become properties of the context.
let panel;
const page = vm.createContext({
    Vue: {reactive: v => v},
    app: {config: {}, component: (name, options) => panel = options},
    console: {error: function () {}},
    css: function () {},
});
for (const v of ['../server-message.js', 'failures-panel.js']) {
    vm.runInContext(fs.readFileSync(`${__dirname}/${v}`, 'utf8'), page);
}
const shown = vm.runInContext('failures_list', page);

describe('failures-panel', function () {
    beforeEach(function () {
        shown.length = 0;
    });
    it('keeps a failure that is tried again and fails once more', async function () {
        // As a page does it: the old message away, the try, the new message.
        async function save() {
            page.failures_remove('save');
            page.failures_add({key: 'save', title: 'Not saved', error: new Error('second'), retry: save});
        }
        page.failures_add({key: 'save', title: 'Not saved', error: new Error('first'), retry: save});
        await panel.methods.click_try_again(shown[0]);
        assert.equal(shown.length, 1);
        assert.equal(shown[0].reason, 'second');
        assert.equal(shown[0].is_retrying, false);
        assert.equal(shown[0].retry, save);
    });
    it('keeps a failure whose new try throws, and the name of its button', async function () {
        for (const retry_label of [undefined, 'Show']) {
            page.failures_add({key: 'save', title: 'Not saved', error: new Error('first'), retry: () => Promise.reject(new Error('second')), retry_label});
            await panel.methods.click_try_again(shown[0]);
            assert.equal(shown.length, 1);
            assert.equal(shown[0].reason, 'second');
            assert.equal(shown[0].is_retrying, false);
            assert.equal(shown[0].retry_label, retry_label ?? 'Try again');
        }
    });
    it('shows a failure while it is tried again, and takes it away when that worked', async function () {
        let count;
        page.failures_add({key: 'save', title: 'Not saved', error: new Error('first'), retry: async function () {
            page.failures_remove('save');
            count = shown.length;
        }});
        await panel.methods.click_try_again(shown[0]);
        assert.equal(count, 1);
        assert.equal(shown.length, 0);
    });
    it('closes a failure that is being tried again, and shows it anew when that fails', async function () {
        let fail;
        page.failures_add({key: 'save', title: 'Not saved', error: new Error('first'), retry: () => new Promise((resolve, reject) => fail = reject)});
        const done = panel.methods.click_try_again(shown[0]);
        panel.methods.click_icon_x(shown[0]);
        assert.equal(shown.length, 0);
        fail(new Error('second'));
        await done;
        assert.equal(shown.length, 1);
        assert.equal(shown[0].reason, 'second');
    });
    it('shows what went wrong where nobody has thought of it, once', function () {
        page.app.config.errorHandler(new TypeError('x is not a function'));
        page.app.config.errorHandler(new TypeError('y is not a function'));
        assert.deepEqual(shown.map(v => [v.title, v.reason]), [['That did not work', 'y is not a function']]);
    });
    it('gives the reason in the words of the server when it has some', function () {
        function reason(status, data) {
            return page.failure_reason({isAxiosError: true, response: {status, data}});
        }
        assert.equal(reason(413, {error: 'The note is too long'}), 'The note is too long');
        assert.equal(reason(413, '{"error":"The note is too long"}'), 'The note is too long');
        assert.equal(reason(502, '<html>Bad gateway</html>'), 'The server answered 502');
        assert.equal(reason(404, 'Not Found'), 'The note is no longer on the server');
        assert.equal(page.failure_reason({isAxiosError: true}), 'The server did not answer');
    });
});
