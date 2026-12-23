const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// utils.js is a classic script: its functions become properties of the context.
const page = vm.createContext({AbortSignal, MediaError: {MEDIA_ERR_NETWORK: 2}, document: {}, fetch: null, localStorage: {}, window: {}});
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

describe('clipboard_write_text', function () {
    let calls;
    let is_copied; // what the browser says of the old way

    beforeEach(function () {
        calls = [];
        is_copied = true;
        page.navigator = {}; // as over plain HTTP
        page.document = {
            activeElement: {focus: () => calls.push('focus')},
            body: {append: v => calls.push(`append ${v.value}`)},
            createElement: () => ({style: {}, select: () => calls.push('select'), remove: () => calls.push('remove')}),
            execCommand: function (name) {
                calls.push(name);
                return is_copied;
            },
        };
    });

    it('copies by the clipboard of the browser', async function () {
        page.navigator.clipboard = {writeText: async v => calls.push(`write ${v}`)};
        await page.clipboard_write_text('x');
        assert.deepEqual(calls, ['write x']);
    });
    it('copies from a field of its own where the browser gives no clipboard, and leaves the focus where it was', async function () {
        await page.clipboard_write_text('x');
        assert.deepEqual(calls, ['append x', 'select', 'copy', 'remove', 'focus']);
    });
    it('fails when the browser did not copy', async function () {
        is_copied = false;
        await assert.rejects(page.clipboard_write_text('x'), /did not copy/);
        assert.deepEqual(calls, ['append x', 'select', 'copy', 'remove', 'focus']);
    });
});

describe('clipboard_read_pictures', function () {
    beforeEach(() => page.File = File);

    it('gives the pictures among what was copied', async function () {
        page.navigator = make_clipboard(['text/html', 'image/png'], ['text/plain'], ['image/png']);
        const files = await page.clipboard_read_pictures();
        assert.deepEqual(Array.from(files, v => [v.name, v.size]), [['image.png', 9], ['image.png', 9]]);
    });
    it('says that there is none', async function () {
        page.navigator = make_clipboard(['text/plain', 'text/html']);
        await assert.rejects(page.clipboard_read_pictures(), /no picture in the clipboard/);
        page.navigator = make_clipboard();
        await assert.rejects(page.clipboard_read_pictures(), /no picture in the clipboard/);
    });
    it('says how to paste where the browser gives no clipboard', async function () {
        page.navigator = {};
        await assert.rejects(page.clipboard_read_pictures(), /HTTPS.* with the keyboard/);
    });

    // Each item by the types it has.
    function make_clipboard(...items) {
        const read = items.map(v => ({types: v, getType: async vv => new Blob([vv])}));
        return {clipboard: {read: async () => read}};
    }
});

describe('media_play', function () {
    const track = {title: 'song.mp3', url: '/song.mp3'};
    let failures;
    let refusal; // the error, while the server does not give the file

    beforeEach(function () {
        failures = [{key: 'play'}, {key: 'save'}];
        refusal = null;
        page.axios = {
            head: async function (url) {
                assert.equal(url, track.url);
                if (refusal) {
                    throw refusal;
                }
                return {headers: {}};
            },
        };
        page.failures_add = function (failure) {
            failures.push(failure);
        };
        page.failures_remove = function (key) {
            failures = failures.filter(v => v.key !== key);
        };
        page.fetch = make_fetch({type: 'basic'});
    });
    afterEach(() => delete page.axios);

    it('plays, and takes away what was said before', async function () {
        const media = make_media();
        await page.media_play(media, track, retry);
        assert.deepEqual(media.calls, ['play']);
        assert.deepEqual(failures, [{key: 'save'}]);
    });
    it('tells why a file does not play', async function () {
        const media = make_media({}, new DOMException('no supported source', 'NotSupportedError'));
        const told = [];
        for (const v of [null, {response: {status: 404}}, {isAxiosError: true}]) {
            refusal = v;
            await page.media_play(media, track, retry);
            const {title, error, retry: again} = failures.pop();
            assert.equal(title, 'Does not play: song.mp3');
            told.push([error.message || error, again]);
        }
        assert.deepEqual(told, [
            ['It is damaged, or of a kind this browser does not play', retry],
            ['It is no longer on the server', undefined], // another try would not bring it back
            [{isAxiosError: true}, retry],
        ]);
    });
    it('says nothing of one that waits for a click, or ended because another was chosen', async function () {
        for (const name of ['NotAllowedError', 'AbortError']) {
            await page.media_play(make_media({}, new DOMException('x', name)), track, retry);
        }
        assert.deepEqual(failures, [{key: 'save'}]);
    });
    it('asks for a file again that broke off, and goes on where it was', async function () {
        const media = make_media({error: {}, currentTime: 40, duration: 180});
        await page.media_play(media, track, retry);
        assert.deepEqual(media.calls, ['load', 'play']);
        assert.equal(media.currentTime, 40);
    });
    it('begins again with one that broke off and stands at its end, or never began', async function () {
        for (const [currentTime, duration] of [[180, 180], [0, NaN]]) {
            const media = make_media({error: {}, currentTime, duration});
            await page.media_play(media, track, retry);
            assert.equal(media.currentTime, 0);
        }
    });
    it('leaves to media_error one that broke off while it played', async function () {
        const error = {code: 3, message: 'PIPELINE_ERROR_DECODE'};
        await page.media_error(make_media({error, duration: NaN}), track, retry);
        assert.equal(failures.length, 2);
        for (const duration of [180, Infinity]) {
            await page.media_error(make_media({error, duration}), track, retry);
            assert.equal(failures.pop().error.message, 'The browser stopped it: PIPELINE_ERROR_DECODE');
        }
    });
    it('tells of a broken connection, and of an error without a message, in words of its own', async function () {
        const reasons = [];
        for (const error of [{code: 2, message: 'PIPELINE_ERROR_READ'}, {code: 2, message: ''}, {code: 3, message: ''}]) {
            await page.media_error(make_media({error, duration: 180}), track, retry);
            reasons.push(failures.pop().error.message);
        }
        assert.deepEqual(reasons, ['The connection broke off', 'The connection broke off', 'The browser stopped it']);
    });

    function make_media(values, play_error = null) {
        const calls = [];
        return {
            calls,
            error: null,
            load: () => calls.push('load'),
            play: async function () {
                calls.push('play');
                if (play_error) {
                    throw play_error;
                }
            },
            ...values,
        };
    }

    function retry() {
    }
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
