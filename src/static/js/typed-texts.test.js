const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const A = '20210501_000001';
const B = '20210501_000002';

describe('typed texts', function () {
    let browser;

    beforeEach(() => browser = make_browser());

    it('come back with their tab when the browser was ended', async function () {
        const tab = browser.open_tab();
        await tab.type('half a note', {[A]: 'note A and more'});
        browser.end();
        const back = browser.open_tab({}, tab.state());
        assert.equal(await back.brought_back(), true);
        assert.deepEqual(back.texts(), ['half a note', {[A]: 'note A and more'}]);
    });
    it('are those of the tab, unless its record is newer', async function () {
        const tab = browser.open_tab();
        await tab.type('half', {[A]: 'note A'});
        const older = tab.stored();
        await tab.type('half a note', {[A]: 'note A and more'});
        browser.end();
        assert.equal(await browser.open_tab(tab.stored()).brought_back(), false);
        browser.end();
        const back = browser.open_tab(older);
        assert.equal(await back.brought_back(), true);
        assert.deepEqual(back.texts(), ['half a note', {[A]: 'note A and more'}]);
    });
    it('do not come back once they were saved', async function () {
        const tab = browser.open_tab();
        await tab.type('half a note', {[A]: 'note A and more'});
        const older = tab.stored();
        await tab.type('', {});
        browser.end();
        const back = browser.open_tab(older);
        await back.brought_back();
        assert.deepEqual(back.texts(), ['', {}]);
    });
    it('are kept for a tab that was left before it could be done', async function () {
        const tab = browser.open_tab({'notes.new_body': '"half a note"'});
        await tab.keep();
        browser.end();
        assert.deepStrictEqual(await browser.open_tab().left(), [[null, 'half a note']]);
    });
    it('are found by another page when their tab is not there any more', async function () {
        const closed = browser.open_tab();
        const open = browser.open_tab();
        const page = browser.open_tab();
        await closed.type('half a note', {[A]: 'note A and more', [B]: 'note B and more'});
        await open.type('in a tab that is open', {});
        await page.type('on this very page', {});
        closed.close();
        page.close();
        assert.deepStrictEqual(await browser.open_tab(page.stored()).left(), [[null, 'half a note'], [A, 'note A and more'], [B, 'note B and more']]);
    });
    it('are not offered when their tab opens at the same time', async function () {
        const tab = browser.open_tab();
        await tab.type('half a note', {});
        browser.end();
        const page = browser.open_tab();
        browser.open_tab({}, tab.state());
        assert.deepEqual(await page.left(), []);
    });
    it('do not come back with their tab once another page has shown them', async function () {
        const tab = browser.open_tab();
        await tab.type('half a note', {[A]: 'note A and more'});
        tab.close();
        const page = browser.open_tab();
        await page.scope.typed_take((await page.scope.typed_find_left())[1]);
        const back = browser.open_tab(tab.stored(), tab.state());
        await back.brought_back();
        assert.deepEqual(back.texts(), ['half a note', {}]);
    });
    it('are not written over when they could not be read', async function () {
        const tab = browser.open_tab();
        await tab.type('half a note', {});
        browser.end();
        browser.is_broken = true;
        const back = browser.open_tab({}, tab.state());
        assert.equal(await back.brought_back(), false);
        browser.is_broken = false;
        await back.type('typed since', {});
        browser.end();
        assert.deepStrictEqual((await browser.open_tab().left()).sort(), [[null, 'half a note'], [null, 'typed since']]);
    });
    it('are given to one page only', async function () {
        const tab = browser.open_tab();
        await tab.type('half a note', {[A]: 'note A and more', [B]: ''});
        browser.end();
        const page = browser.open_tab();
        const [new_note, note_a, note_b] = await page.scope.typed_find_left();
        const editing_notes = new Map();
        assert.equal(await page.scope.typed_take(new_note), 'half a note');
        await page.scope.typed_open(note_a, editing_notes);
        assert.equal(editing_notes.get(A).body, 'note A and more');
        await assert.rejects(page.scope.typed_open(note_a, editing_notes), /Another text is open in this note/);
        await assert.rejects(page.scope.typed_take(note_a), /It is not there any more/);
        await assert.rejects(page.scope.typed_take(new_note), /It is not there any more/);
        assert.deepEqual(await browser.open_tab().left(), [[B, '']]);
        assert.equal(await page.scope.typed_take(note_b), ''); // all of its text was deleted
    });
    it('of a tab and of its copy are kept side by side', async function () {
        const tab = browser.open_tab();
        await tab.type('half a note', {});
        const copy = browser.open_tab(tab.stored(), tab.state());
        await copy.type('half a note, changed in the copy', {});
        browser.end();
        assert.deepStrictEqual(await browser.open_tab().left(), [[null, 'half a note'], [null, 'half a note, changed in the copy']]);
    });
    it('of one user are not shown to another', async function () {
        const tab = browser.open_tab({}, null, 'alice');
        await tab.type('of Alice', {[A]: 'of Alice too'});
        tab.close();
        const same_tab = browser.open_tab(tab.stored(), tab.state(), 'bob');
        assert.equal(await same_tab.brought_back(), false);
        assert.deepEqual(same_tab.texts(), ['', {}]);
        assert.deepEqual(await same_tab.left(), []);
        await same_tab.type('of Bob', {});
        same_tab.close();
        assert.deepStrictEqual(await browser.open_tab({}, tab.state(), 'bob').left(), [[null, 'of Bob']]);
        assert.deepStrictEqual(await browser.open_tab({}, null, 'alice').left(), [[null, 'of Alice'], [A, 'of Alice too']]);
    });
    it('leave an empty record for a month', async function () {
        add('old', 31, '');
        add('recent', 29, '');
        add('full', 400, 'half a note');
        assert.deepEqual(await browser.open_tab().left(), []);
        assert.deepEqual(Array.from(browser.records.keys()), ['recent', 'full']);

        function add(tab_uid, days, new_body) {
            browser.records.set(tab_uid, {tab_uid, user_uid: 'bob', at: Date.now() - days*24*3600*1000, new_body, edited_bodies: {}});
        }
    });
    it('leave no record when nothing was typed, and are not written twice', async function () {
        const tab = browser.open_tab();
        await tab.type('', {});
        assert.equal(browser.records.size, 0);
        await tab.type('half a note', {});
        const [{at}] = browser.records.values();
        await tab.type('half a note', {});
        assert.equal(browser.records.values().next().value.at, at);
    });
    it('are kept in the tab when the browser has no place for records', async function () {
        browser = make_browser(null);
        const tab = browser.open_tab();
        await tab.type('half a note', {[A]: 'note A and more'});
        const reloaded = browser.open_tab(tab.stored(), tab.state());
        assert.equal(await reloaded.brought_back(), false);
        assert.deepEqual(reloaded.texts(), ['half a note', {[A]: 'note A and more'}]);
        assert.deepEqual(await reloaded.left(), []);
    });
    it('are offered with what is known of them', function () {
        const page = browser.open_tab();
        const at = new Date(2026, 11, 23, 9, 5).getTime();
        page.scope.typed_offer({tab_uid: 't', at, note_uid: null, body: 'Trip to Rome\n\nPassports'}, false);
        page.scope.typed_offer({tab_uid: 't', at, note_uid: A, body: 'note A'}, true);
        page.scope.typed_offer({tab_uid: null, note_uid: A, body: 'note A'}, true);
        assert.deepEqual(page.failures.map(v => [v.title, v.error, v.retry_label]), [
            ['Not saved: “Trip to Rome”', 'Typed in another tab, 2026/12/23 09:05', 'Show'],
            ['Not saved: “note A”', 'Typed in another tab, 2026/12/23 09:05; its note is not on the server', 'Show'],
            ['Not saved: “note A”', 'Its note is not on the server', 'Show'],
        ]);
        assert.equal(new Set(page.failures.map(v => v.key)).size, 3);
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
        const {scope} = make_browser().open_tab();
        assert.deepEqual(scope.edited_bodies(editing_notes), {'typed': 'old and new', 'not saved': 'new', 'back after a reload': 'new'});
    });
});

// A browser, as far as the script uses it. `records` is what its database has, null for a browser without one.
function make_browser(records = new Map())
{
    const channels = new Set();
    let now = Date.now(); // one key after another
    const out = {records, is_broken: false, open_tab, end: () => channels.clear()};
    return out;

    // `stored`: what the browser gives back with the tab. The scripts are classic ones: their functions become
    // properties of the context.
    function open_tab(stored = {}, state = null, user_uid = '') {
        const kept = {...stored};
        const failures = [];
        const mine = new Set();
        const scope = vm.createContext({
            BroadcastChannel: class {
                constructor() {
                    this.listeners = new Set();
                    channels.add(this);
                    mine.add(this);
                }
                addEventListener(name, fn) {
                    this.listeners.add(fn);
                }
                removeEventListener(name, fn) {
                    this.listeners.delete(fn);
                }
                postMessage(data) {
                    const listeners = Array.from(channels).filter(v => v !== this).flatMap(v => [...v.listeners]);
                    for (const fn of listeners) {
                        fn({data});
                    }
                }
                close() {
                    channels.delete(this);
                }
            },
            Date: class extends Date {
                static now() {
                    return ++now;
                }
            },
            clearTimeout: clearImmediate,
            console: {error: () => {}, warn: () => {}},
            document: {addEventListener: () => {}, querySelector: () => ({content: user_uid})},
            failures_add: v => failures.push(v),
            history: {state, replaceState: v => scope.history.state = v},
            indexedDB: records && make_database(records, () => out.is_broken),
            localStorage: {getItem: () => null},
            sessionStorage: {
                getItem: v => kept[v] ?? null,
                removeItem: v => delete kept[v],
                setItem: (k, v) => kept[k] = v,
            },
            setTimeout: setImmediate,
            window: {addEventListener: () => {}},
        });
        for (const name of ['utils', 'typed-texts']) {
            vm.runInContext(fs.readFileSync(`${__dirname}/${name}.js`, 'utf8'), scope);
        }
        return {
            scope,
            failures,
            brought_back: () => vm.runInContext('typed_brought_back', scope),
            close: function () {
                for (const channel of mine) {
                    channel.close();
                }
            },
            keep: () => scope.typed_keep(),
            // A list of this realm, to be compared strictly: for the loose deepEqual of node 26 anything equals a null in a list.
            left: async () => Array.from(await scope.typed_find_left(), v => [v.note_uid, v.body]),
            state: () => scope.history.state,
            stored: () => ({...kept}),
            texts: () => [scope.load_typed('notes.new_body', ''), Object.fromEntries(Array.from(scope.load_editing_notes(), v => [v[0], v[1].body]))],
            type: async function (new_body, edited_bodies) {
                scope.save_typed('notes.new_body', new_body);
                scope.save_typed('notes.edited_bodies', edited_bodies);
                await scope.typed_keep();
            },
        };
    }
}

function make_database(records, is_broken)
{
    return {open: make_opening};

    function make_opening() {
        const out = new EventTarget();
        out.result = {createObjectStore: () => {}, transaction: make_change};
        setImmediate(function () {
            if (is_broken()) {
                out.dispatchEvent(new Event('error'));
                return;
            }
            out.dispatchEvent(new Event('upgradeneeded'));
            out.dispatchEvent(new Event('success'));
        });
        return out;
    }

    // Done when all that was asked for is answered.
    function make_change() {
        let waiting = 0;
        const change = new EventTarget();
        const store = {
            transaction: {commit: () => {}},
            delete: v => ask(() => records.delete(v)),
            get: v => ask(() => structuredClone(records.get(v))),
            getAll: () => ask(() => structuredClone(Array.from(records.values()))),
            put: v => ask(() => void records.set(v.tab_uid, structuredClone(v))),
        };
        return Object.assign(change, {objectStore: () => store});

        function ask(fn) {
            const out = new EventTarget();
            out.result = fn();
            ++waiting;
            setImmediate(function () {
                out.dispatchEvent(new Event('success'));
                if (!--waiting) {
                    change.dispatchEvent(new Event('complete'));
                }
            });
            return out;
        }
    }
}
