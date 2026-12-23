const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// utils.js is a classic script: its functions become properties of the context.
const page = vm.createContext({AbortSignal, document: {}, fetch: null, localStorage: {}, window: {}});
vm.runInContext(fs.readFileSync(`${__dirname}/utils.js`, 'utf8'), page);

describe('http_get_json', function () {
    afterEach(() => delete page.axios);

    it('asks the server whether the answer the browser has kept is still the one', async function () {
        const calls = [];
        page.axios = {
            get: async function (url, options) {
                calls.push([url, options]);
                return {headers: {}, data: {uid: 'x'}};
            },
        };
        assert.deepEqual(await page.http_get_json('/a', {timeout: 5}), {uid: 'x'});
        assert.equal(await page.http_get_utf8('/b').then(v => v.uid), 'x');
        const options = {adapter: 'fetch', fetchOptions: {cache: 'no-cache'}};
        assert.deepEqual(calls, [
            ['/a', {...options, responseType: 'json', timeout: 5}],
            ['/b', {...options, responseType: 'text'}],
        ]);
    });
});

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

describe('edited_bodies', function () {
    it('gives what was typed and what could not be saved, and nothing else', function () {
        const editing_notes = new Map([
            ['typed', {body: 'old and new', original: 'old'}],
            ['only opened', {body: 'old', original: 'old'}],
            ['not saved', {body: 'new', original: 'new', failure_key: 'save'}],
            ['back after a reload', {body: 'new'}],
        ]);
        assert.deepEqual(page.edited_bodies(editing_notes), {'typed': 'old and new', 'not saved': 'new', 'back after a reload': 'new'});
    });
});

describe('scroll_anchor_hold', function () {
    it('keeps the text being typed where it was', function () {
        const field = make_elem(400, 480);
        assert.equal(scrolled_after([make_elem(200, 390), make_elem(395, 700)], field, () => field.move(131)), 131);
    });
    it('keeps the note in the middle when nothing is typed, or it is typed out of sight', function () {
        const cards = [make_elem(-300, 100), make_elem(110, 700), make_elem(710, 1000)];
        assert.equal(scrolled_after(cards, null, () => cards[1].move(-48)), -48);
        assert.equal(scrolled_after(cards, make_elem(-900, -800), () => cards[1].move(131)), 131);
    });
    it('leaves the page alone when there is nothing to keep', function () {
        const card = make_elem(110, 460);
        assert.equal(scrolled_after([card], null, () => card.isConnected = false), 0);
        assert.equal(scrolled_after([], null, () => null), 0);
    });
});

// How far the page scrolls by itself when `change` is made to it. Its window is 900 high.
function scrolled_after(cards, field, change)
{
    let out = 0;
    let frame;
    page.document = {querySelector: () => field, querySelectorAll: () => cards};
    page.window = {innerHeight: 900, scrollBy: (x, y) => out += y};
    page.requestAnimationFrame = function (fn) {
        frame = fn;
    };
    page.scroll_anchor_hold();
    change();
    frame();
    return out;
}

function make_elem(top, bottom)
{
    return {
        isConnected: true,
        getBoundingClientRect: () => ({top, bottom}),
        move: function (dy) {
            top += dy;
            bottom += dy;
        },
    };
}

// A `fetch` that gives `answer`, whatever it is asked.
function make_fetch(answer)
{
    return async function () {
        return answer;
    };
}
