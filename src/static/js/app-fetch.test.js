const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// app-fetch.js is a classic script: its function becomes a property of the context.
const page = vm.createContext({fetch: null});
vm.runInContext(fs.readFileSync(`${__dirname}/app-fetch.js`, 'utf8'), page);

describe('app_fetch', function () {
    it('gives the answer of the app, a failed one too', async function () {
        const calls = [];
        const response = {type: 'basic', ok: false, status: 404};
        page.fetch = async function (...args) {
            calls.push(args);
            return response;
        };
        assert.equal(await page.app_fetch('/r/x', {method: 'PUT'}), response);
        assert.deepEqual(calls, [['/r/x', {method: 'PUT', redirect: 'manual'}]]);
    });
    it('refuses a redirect: the sign-in page is no answer of the app', async function () {
        page.fetch = async function () {
            return {type: 'opaqueredirect', ok: false, status: 0};
        };
        await assert.rejects(page.app_fetch('/r/x'), {is_signed_out: true});
    });
    it('passes on a server that does not answer', async function () {
        const error = new TypeError('Failed to fetch');
        page.fetch = async function () {
            throw error;
        };
        await assert.rejects(page.app_fetch('/r/x'), error);
    });
});
