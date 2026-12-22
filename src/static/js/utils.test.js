const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// utils.js is a classic script: its functions become properties of the context.
const page = vm.createContext({AbortSignal, document: {}, fetch: null, localStorage: {}, window: {}});
vm.runInContext(fs.readFileSync(`${__dirname}/utils.js`, 'utf8'), page);

describe('http_data', function () {
    it('gives what the server answered', async function () {
        const response = {headers: {'content-type': 'application/json; charset=utf-8'}, data: {uid: 'x'}};
        assert.deepEqual(await page.http_data(Promise.resolve(response)), {uid: 'x'});
    });
    it('gives an empty answer, which has no content type', async function () {
        assert.equal(await page.http_data(Promise.resolve({headers: {}, data: ''})), '');
    });
    it('refuses a page: the proxy sent the request to its sign-in form', async function () {
        const response = {headers: {'content-type': 'text/html'}, data: '<form>'};
        await assert.rejects(page.http_data(Promise.resolve(response)), {is_signed_out: true});
    });
    it('tells a lost session from a server that does not answer', async function () {
        const error = new Error('Network Error');
        page.fetch = make_fetch({type: 'opaqueredirect'});
        await assert.rejects(page.http_data(Promise.reject(error)), {is_signed_out: true});
        page.fetch = make_fetch({type: 'basic'});
        await assert.rejects(page.http_data(Promise.reject(error)), error);
        page.fetch = make_fetch(Promise.reject(new Error('Failed to fetch')));
        await assert.rejects(page.http_data(Promise.reject(error)), error);
    });
    it('passes on an error the server answered with', async function () {
        const error = Object.assign(new Error('409'), {response: {status: 409}});
        page.fetch = make_fetch({type: 'opaqueredirect'});
        await assert.rejects(page.http_data(Promise.reject(error)), error);
    });
});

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

// A `fetch` that gives `answer`, whatever it is asked.
function make_fetch(answer)
{
    return async function () {
        return answer;
    };
}
