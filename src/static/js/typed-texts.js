// What is typed and not saved yet: the text of a new note and those of the open editors. Each
// tab has its own, for others may be editing the same note. It is kept in two places:
//
// - In the tab, at every key: through a reload, a link to another page, a tab closed and opened
//   again.
// - In the browser, half a second later, as the record of the tab. A browser that was ended, as
//   phones do, brings the tab back with nothing stored in it, or with what was there a while
//   before: the tab finds its record by its uid, which is in its history as well. When the tab
//   does not come back, the next page offers what is in its record. The records are in
//   IndexedDB, for Chrome writes localStorage to the disk once a minute.

const NEW_BODY_STORAGE_KEY = 'notes.new_body';
const EDITED_BODIES_STORAGE_KEY = 'notes.edited_bodies';
const TYPED_TAB_STORAGE_KEY = 'notes.typed_tab';
const TYPED_KEEP_MS = 500;
const TYPED_ANSWER_MS = 1000; // the other tabs have so long to say that they are there
// How long a record without a text is kept: it tells a tab brought back that all was saved.
const TYPED_EMPTY_MS = 30*24*3600*1000;

// The server writes it into the page. Somebody else may sign in in the same browser, and must
// not see what was typed here.
const typed_user_uid = document.querySelector('meta[name="user-uid"]').content;
let typed_database = null; // promise of the connection
let typed_tab = typed_tab_read(); // {uid, user_uid, at}, `at` is when something was typed last
let typed_channel = typed_channel_open();
const typed_living_tabs = typed_living_tabs_ask(); // promise of the set of their uids
// Promise: whether the record had something newer than the tab. The page shows it then.
const typed_brought_back = typed_bring_back();
// Now as well: the page before may have been left too early to do it.
let typed_keep_timer = setTimeout(typed_keep, TYPED_KEEP_MS);

// A page that is hidden may be ended next, without another word.
document.addEventListener('visibilitychange', typed_keep_pending);

window.addEventListener('pagehide', function () {
    typed_keep_pending();
    typed_channel.close(); // a message would drop the page from the browser's memory
});

window.addEventListener('pageshow', function (event) {
    if (event.persisted) {
        typed_tab = typed_tab_read(); // the pages after it have used the tab
        typed_channel = typed_channel_open();
    }
});

function load_typed(key, otherwise)
{
    return JSON.parse(sessionStorage.getItem(key)) ?? otherwise;
}

function save_typed(key, value)
{
    const json = JSON.stringify(value);
    if (json === sessionStorage.getItem(key)) {
        return;
    }
    try {
        sessionStorage.setItem(key, json);
    }
    catch (error) {
        console.error(error); // longer than the browser takes: it is on the page alone
    }
    typed_tab.at = Date.now();
    typed_keep_timer ??= setTimeout(typed_keep, TYPED_KEEP_MS);
}

// uid → {body}, the editors that were open with something typed in them.
function load_editing_notes()
{
    const out = new Map();
    for (const [uid, body] of Object.entries(load_typed(EDITED_BODIES_STORAGE_KEY, {}))) {
        out.set(uid, {body});
    }
    return out;
}

// uid → body. An editor in which nothing was typed has nothing to keep, unless its
// text is one that could not be saved.
function edited_bodies(editing_notes)
{
    const out = {};
    for (const [uid, {body, original, failure_key}] of editing_notes) {
        if (failure_key || (body !== original)) {
            out[uid] = body;
        }
    }
    return out;
}

// [{tab_uid, at, note_uid, body}], what was typed in tabs that are not there any more. `note_uid`
// is null for the text of a new note.
async function typed_find_left()
{
    const out = [];
    const living_tabs = await typed_living_tabs;
    const records = await typed_records_use('readonly', v => v.getAll()).catch(() => []);
    for (const record of records) {
        const {tab_uid, user_uid, at, new_body, edited_bodies} = record;
        if (is_typed_empty(record) && (at < Date.now() - TYPED_EMPTY_MS)) {
            typed_records_use('readwrite', v => v.delete(tab_uid)).catch(console.warn);
        }
        if ((user_uid !== typed_user_uid) || (tab_uid === typed_tab.uid) || living_tabs.has(tab_uid)) {
            continue;
        }
        if (new_body.trim()) {
            out.push({tab_uid, at, note_uid: null, body: new_body});
        }
        for (const [note_uid, body] of Object.entries(edited_bodies)) {
            out.push({tab_uid, at, note_uid, body});
        }
    }
    return out;
}

// Tells that a text is there, with a button that calls `show`. `tab_uid` is null for one of this
// tab.
function typed_offer(text, is_note_gone, show)
{
    const {tab_uid, at, note_uid, body} = text;
    const facts = [
        tab_uid && `typed in another tab, ${format_date(new Date(at)).slice(0, 16)}`,
        is_note_gone && 'its note is not on the server',
    ];
    failures_add({
        key: `typed:${tab_uid}:${note_uid}`,
        title: `Not saved: ${note_label(body)}`,
        error: facts.filter(v => v).join('; ').replace(/^./, v => v.toUpperCase()),
        retry: () => show(text),
        retry_label: 'Show',
    });
}

// Opens the editor of its note with a text that was left.
async function typed_open(text, editing_notes)
{
    if (editing_notes.has(text.note_uid)) {
        throw new Error('Another text is open in this note: save it or cancel it first');
    }
    editing_notes.set(text.note_uid, {body: await typed_take(text)});
}

// Moves a text out of the record of its tab: the page that shows it keeps it from now on.
async function typed_take({tab_uid, note_uid})
{
    let out;
    await typed_records_use('readwrite', function (records) {
        const request = records.get(tab_uid);
        request.addEventListener('success', function () {
            const record = request.result;
            ++record.at; // newer than what its tab has: the text does not come back with it
            if (note_uid) {
                out = record.edited_bodies[note_uid];
                delete record.edited_bodies[note_uid];
            }
            else {
                out = record.new_body || undefined;
                record.new_body = '';
            }
            records.put(record);
        });
        return request;
    });
    if (out === undefined) {
        throw new Error('It is not there any more: another tab has shown it, saved it or dropped it');
    }
    return out;
}

function typed_tab_read()
{
    const tab = JSON.parse(sessionStorage.getItem(TYPED_TAB_STORAGE_KEY));
    if (!tab) {
        return {uid: history.state?.typed_tab_uid ?? null, user_uid: typed_user_uid, at: 0};
    }
    if (tab.user_uid === typed_user_uid) {
        return tab;
    }
    // Somebody else has signed in since. What was typed stays in the record, for its own user.
    for (const key of [NEW_BODY_STORAGE_KEY, EDITED_BODIES_STORAGE_KEY, TYPED_TAB_STORAGE_KEY]) {
        sessionStorage.removeItem(key);
    }
    return {uid: null, user_uid: typed_user_uid, at: 0};
}

async function typed_bring_back()
{
    const {uid, at} = typed_tab; // before anything is typed on this page
    if (!uid) {
        return false;
    }
    try {
        const record = await typed_records_use('readonly', v => v.get(uid));
        if (record && (record.user_uid !== typed_user_uid)) {
            typed_tab.uid = null;
            return false;
        }
        if (!record || (record.at <= at)) {
            return false;
        }
        typed_tab.at = record.at;
        sessionStorage.setItem(NEW_BODY_STORAGE_KEY, JSON.stringify(record.new_body));
        sessionStorage.setItem(EDITED_BODIES_STORAGE_KEY, JSON.stringify(record.edited_bodies));
        return true;
    }
    catch (error) {
        console.warn('What was typed before could not be read:', error);
        typed_tab.uid = null; // its record stays as it is, for the next page
        return false;
    }
}

function typed_keep_pending()
{
    if (typed_keep_timer) {
        typed_keep();
    }
}

async function typed_keep()
{
    clearTimeout(typed_keep_timer);
    typed_keep_timer = null;
    await typed_brought_back;
    if ((await typed_living_tabs).has(typed_tab.uid)) {
        typed_tab.uid = null; // this tab was made as a copy of the one that has it
    }
    const texts = {new_body: load_typed(NEW_BODY_STORAGE_KEY, ''), edited_bodies: load_typed(EDITED_BODIES_STORAGE_KEY, {})};
    if (!typed_tab.uid && is_typed_empty(texts)) {
        return;
    }
    typed_tab.uid ??= `${Date.now()}_${Math.random().toString(36).slice(2)}`;
    try {
        sessionStorage.setItem(TYPED_TAB_STORAGE_KEY, JSON.stringify(typed_tab));
        if (history.state?.typed_tab_uid !== typed_tab.uid) {
            history.replaceState({...history.state, typed_tab_uid: typed_tab.uid}, '');
        }
        const {uid, user_uid, at} = typed_tab;
        await typed_records_use('readwrite', function (records) {
            const request = records.put({tab_uid: uid, user_uid, at, ...texts});
            records.transaction.commit(); // a page that is being left would not live to do it
            return request;
        });
    }
    catch (error) {
        console.warn('What is typed is kept in this tab alone:', error);
    }
}

function is_typed_empty({new_body, edited_bodies})
{
    return !new_body.trim() && !Object.keys(edited_bodies).length;
}

// Runs `fn` with the store of the records, and gives the result of the request it makes. The
// database stays open: a page that is being left has no time to open it.
async function typed_records_use(mode, fn)
{
    typed_database ??= typed_database_open();
    try {
        const change = (await typed_database).transaction('typed', mode);
        const request = fn(change.objectStore('typed'));
        return await new Promise(function (resolve, reject) {
            change.addEventListener('complete', () => resolve(request.result));
            change.addEventListener('abort', () => reject(change.error));
        });
    }
    catch (error) {
        typed_database = null; // a phone may have closed it: the next one opens it again
        throw error;
    }
}

function typed_database_open()
{
    return new Promise(function (resolve, reject) {
        const opening = indexedDB.open('notes', 1);
        opening.addEventListener('upgradeneeded', () => opening.result.createObjectStore('typed', {keyPath: 'tab_uid'}));
        opening.addEventListener('error', () => reject(opening.error));
        opening.addEventListener('success', () => resolve(opening.result));
    });
}

function typed_channel_open()
{
    const out = new BroadcastChannel('typed');
    out.addEventListener('message', function (event) {
        if (event.data.is_question && typed_tab.uid) {
            out.postMessage({tab_uid: typed_tab.uid});
        }
    });
    return out;
}

async function typed_living_tabs_ask()
{
    const out = new Set();
    typed_channel.addEventListener('message', add);
    typed_channel.postMessage({is_question: true, tab_uid: typed_tab.uid});
    await new Promise(v => setTimeout(v, TYPED_ANSWER_MS));
    typed_channel.removeEventListener('message', add); // the later answers are for others
    return out;

    function add(event) {
        if (event.data.tab_uid) {
            out.add(event.data.tab_uid);
        }
    }
}
