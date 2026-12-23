const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// index.html and note.html with a network that answers when the test says so: what is changed quickly, one after
// another, and the lists that were asked for before and are answered after. Vue and axios are made up here.

const A = '20210501_000001';
const B = '20210501_000002';
const C = '20210501_000003';
const HEARTS_PATH = 'apps/mini-player/hearts.json';
const GET_HEARTS = `GET ${A}/files/${HEARTS_PATH}`;

describe('the list of notes', function () {
    it('sends the texts of a note one after another, and shows the last one', async function () {
        const page = await make_list({[A]: 'first', [B]: 'other'});
        page.save(A, 'second');
        page.save(A, 'third');
        page.save(B, 'of another note');
        await pause();
        assert.deepEqual(page.sent(), [`PATCH ${A} second`, `PATCH ${B} of another note`]);
        await page.answer(`PATCH ${A} second`);
        assert.deepEqual(page.sent(), [`PATCH ${B} of another note`, `PATCH ${A} third`]);
        assert.equal(page.shown()[A], 'third');
        await page.answer(`PATCH ${A} third`);
        assert.equal(page.shown()[A], 'third');
        assert.deepEqual(page.failures(), []);
    });
    it('gives a text the time it needs, and no more', async function () {
        const page = await make_list({[A]: 'first', [B]: 'other'});
        page.save(A, 'x'.repeat(100000));
        page.save(B, 'x');
        await pause();
        assert.deepEqual(page.requests.map(v => Math.round(v.timeout/1000)), [40, 30]);
    });
    it('goes on to the next text when one had no answer, and tells only of the last', async function () {
        const page = await make_list({[A]: 'first'});
        page.save(A, 'second');
        page.save(A, 'third');
        await pause();
        await page.fail(`PATCH ${A} second`);
        assert.equal(page.shown()[A], 'third');
        assert.deepEqual(page.failures(), []);
        await page.fail(`PATCH ${A} third`);
        assert.equal(page.shown()[A], 'first');
        assert.deepEqual(page.failures(), ['Not saved: “third”']);
        assert.equal(page.app.editing_notes.get(A).body, 'third');
    });
    it('leaves a text that is too long in its editor, and shows and sends nothing of it', () => check_too_long(make_list({[A]: 'first'}), 'Not saved: \u201clong\u201d'));
    it('shows what was stored when the last of two texts was not', async function () {
        const page = await make_list({[A]: 'first'});
        page.save(A, 'second');
        page.save(A, 'third');
        await pause();
        await page.answer(`PATCH ${A} second`);
        await page.fail(`PATCH ${A} third`);
        assert.equal(page.shown()[A], 'second');
    });
    it('keeps a text saved since a list was asked for, and takes the next list as it is', async function () {
        const page = await make_list({[A]: 'first'});
        page.app.refresh();
        page.save(A, 'second');
        await pause();
        await page.answer(`PATCH ${A} second`);
        await page.answer('GET notes', list({[A]: 'first'}));
        assert.equal(page.shown()[A], 'second');
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'from the phone'}));
        assert.equal(page.shown()[A], 'from the phone');
    });
    it('brings back no note that was deleted since the list was asked for', async function () {
        const page = await make_list({[A]: 'first', [B]: 'other'});
        page.app.refresh();
        page.app.remove_note(page.note(A));
        assert.deepEqual(Object.keys(page.shown()), [B]);
        await pause();
        await page.answer(`DELETE ${A}`);
        await page.answer('GET notes', list({[A]: 'first', [B]: 'other'}));
        assert.deepEqual(Object.keys(page.shown()), [B]);
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'taken from the trash', [B]: 'other'}));
        assert.equal(page.shown()[A], 'taken from the trash');
    });
    it('brings back no file that was deleted since the list was asked for', async function () {
        const page = await make_list({[A]: ['first', 'one.txt', 'two.txt']});
        page.app.refresh();
        page.app.remove_note_file(page.note(A), {path: 'one.txt'});
        assert.equal(page.shown()[A], 'first + two.txt');
        await pause();
        await page.answer(`DELETE ${A}/files/one.txt`);
        await page.answer('GET notes', list({[A]: ['first', 'one.txt', 'two.txt']}));
        assert.equal(page.shown()[A], 'first + two.txt');
        page.app.refresh();
        await page.answer('GET notes', list({[A]: ['first', 'one.txt', 'two.txt']}));
        assert.equal(page.shown()[A], 'first + one.txt, two.txt');
    });
    it('shows what could not be deleted where it was', async function () {
        const page = await make_list({[A]: ['first', 'one.txt', 'two.txt'], [B]: 'other'});
        const before = JSON.stringify(page.shown());
        page.app.remove_note_file(page.note(A), {path: 'one.txt'});
        page.app.remove_note(page.note(A));
        await pause();
        await page.fail(`DELETE ${A}`);
        await page.fail(`DELETE ${A}/files/one.txt`);
        assert.equal(JSON.stringify(page.shown()), before);
        assert.deepEqual(page.failures(), ['Not deleted: “first”', 'Not deleted: one.txt']);
    });
    it('deletes a note after its text was saved, and says nothing more of that text', async function () {
        const page = await make_list({[A]: 'first'});
        page.save(A, 'second');
        page.app.remove_note(page.note(A));
        await pause();
        assert.deepEqual(page.sent(), [`PATCH ${A} second`]);
        await page.fail(`PATCH ${A} second`);
        assert.deepEqual(page.failures(), ['Not saved: “second”']);
        await page.answer(`DELETE ${A}`);
        assert.deepEqual(page.failures(), []);
        assert.equal(page.app.editing_notes.size, 0);
        assert.deepEqual(page.shown(), {});
    });
    it('takes a note and a file that are gone already for deleted', async function () {
        const page = await make_list({[A]: ['first', 'one.txt', 'two.txt'], [B]: 'other'});
        page.app.remove_note_file(page.note(A), {path: 'one.txt'});
        await page.fail(`DELETE ${A}/files/one.txt`, 404);
        await page.answer('GET notes', list({[A]: ['first', 'two.txt'], [B]: 'other'}));
        page.app.remove_note(page.note(B));
        await pause();
        await page.fail(`DELETE ${B}`, 404);
        await page.answer('GET notes', list({[A]: ['first', 'two.txt']}));
        assert.deepEqual(page.failures(), []);
        assert.deepEqual(page.shown(), {[A]: 'first + two.txt'});
    });
    it('believes a 404 only when the list says the same: a proxy without its server gives one too', async function () {
        const texts = {[A]: ['first', 'one.txt'], [B]: 'other'};
        const page = await make_list(texts);
        page.app.remove_note_file(page.note(A), {path: 'one.txt'});
        await page.fail(`DELETE ${A}/files/one.txt`, 404);
        await page.answer('GET notes', list(texts));
        page.app.remove_note(page.note(B));
        await pause();
        await page.fail(`DELETE ${B}`, 404);
        await page.fail('GET notes', 404);
        assert.deepEqual(page.failures(), ['Not deleted: one.txt', 'Not deleted: “other”']);
        assert.deepEqual(page.shown(), {[A]: 'first + one.txt', [B]: 'other'});
    });
    it('never puts an older list in the place of a newer one, nor tells that it failed', async function () {
        const page = await make_list({[A]: 'first'});
        page.app.refresh();
        page.app.refresh();
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'newest'}), 2);
        await page.answer('GET notes', list({[A]: 'older'}), 1);
        await page.fail('GET notes');
        assert.equal(page.shown()[A], 'newest');
        assert.deepEqual(page.failures(), []);
        page.app.refresh();
        await page.fail('GET notes');
        assert.deepEqual(page.failures(), ['The notes did not load']);
    });
    it('has a new note once: before its answer, after it, and with a list from before it', async function () {
        const page = await make_list({[A]: 'first'});
        page.app.refresh();
        page.app.note_create_start({uid: 'tmp_1', body: 'new'});
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'first', [B]: 'new'}), 1);
        assert.deepEqual(page.shown(), {tmp_1: 'new', [A]: 'first'});
        page.app.note_create_done({uid: 'tmp_1', note_uid: B, body: 'new'});
        assert.deepEqual(page.shown(), {[B]: 'new', [A]: 'first'});
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'first'}));
        assert.deepEqual(page.shown(), {[B]: 'new', [A]: 'first'});
        await page.answer('GET notes', list({[A]: 'first'}));
        assert.deepEqual(page.shown(), {[A]: 'first'});
    });
    it('has a new note once when a list brought it with another text', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'tmp_1', body: 'new'});
        page.app.refresh();
        await page.answer('GET notes', list({[B]: ''}));
        page.app.note_create_done({uid: 'tmp_1', note_uid: B, body: 'new'});
        assert.deepEqual(page.app.notes.map(v => v.uid), [B]);
    });
    it('keeps the card of a new note, where a text may be typed already', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'tmp_1', body: 'new'});
        page.app.note_create_done({uid: 'tmp_1', note_uid: B, body: 'new'});
        page.app.refresh();
        await page.answer('GET notes', list({[B]: 'new'}));
        assert.equal(page.note(B).key, 'tmp_1');
    });
    it('keeps the files of a new note that were added since the list was asked for', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'tmp_1', body: 'new'});
        page.app.note_create_done({uid: 'tmp_1', note_uid: B, body: 'new', pending_create: true});
        page.app.refresh();
        page.app.note_files_done({note_uid: B, files: [{path: 'one.txt'}]});
        await page.answer('GET notes', list({[B]: 'new'}));
        assert.equal(page.shown()[B], 'new + one.txt');
    });
    it('sends the last text of a new note once the server has made it', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'new_1', body: 'new'});
        page.save('new_1', 'second');
        page.save('new_1', 'third');
        await pause();
        assert.deepEqual(page.sent(), []);
        assert.deepEqual(page.shown(), {new_1: 'third'});
        page.app.note_create_done({uid: 'new_1', note_uid: B, body: 'new'});
        await pause();
        assert.deepEqual(page.sent(), [`PATCH ${B} third`]);
        assert.deepEqual(page.shown(), {[B]: 'third'});
        await page.fail(`PATCH ${B} third`);
        assert.deepEqual(page.shown(), {[B]: 'new'});
        assert.deepEqual(page.failures(), ['Not saved: “third”']);
        assert.deepEqual(page.app.unsaved_bodies, {[B]: 'third'}); // back in its editor
    });
    it('sends a text at once when its note is made and only files are still on the way', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'new_1', body: 'new'});
        page.app.note_create_done({uid: 'new_1', note_uid: B, body: 'new', pending_create: true});
        page.save(B, 'second');
        page.app.remove_note(page.note(B));
        await pause();
        await page.answer(`PATCH ${B} second`);
        assert.deepEqual(page.sent(), [`DELETE ${B}`]);
    });
    it('keeps what is typed in a new note, and the filter by its links, when the server has made it', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'new_1', body: 'new'});
        page.type('new_1', 'typed so far');
        page.app.filter_links(page.note('new_1'));
        page.app.note_create_done({uid: 'new_1', note_uid: B, body: 'new'});
        assert.deepEqual(Array.from(page.app.editing_notes, v => [v[0], v[1].body]), [[B, 'typed so far']]);
        assert.equal(page.app.link_focus_uid, B);
    });
    it('deletes a new note once the server has made it, after its last text', async function () {
        const page = await make_list({[A]: 'first'});
        const forgotten = [];
        page.app.$refs.composer = {forget_files: v => forgotten.push(v)};
        page.app.note_create_start({uid: 'new_1', body: 'new'});
        page.save('new_1', 'second');
        page.app.remove_note(page.note('new_1'));
        await pause();
        assert.deepEqual([page.sent(), page.shown()], [[], {[A]: 'first'}]);
        page.app.note_create_done({uid: 'new_1', note_uid: B, body: 'new'});
        assert.deepEqual(page.shown(), {[A]: 'first'});
        await pause();
        await page.answer(`PATCH ${B} second`);
        assert.deepEqual(forgotten, []);
        await page.answer(`DELETE ${B}`);
        assert.deepEqual([page.sent(), page.shown(), page.failures()], [[], {[A]: 'first'}, []]);
        assert.deepEqual(forgotten, [B]);
    });
    it('gives the field the last text of a note that the server refuses', async function () {
        const page = await make_list({});
        const restored = [];
        page.app.$refs.composer = {restore: v => restored.push(v.body)};
        refuse(() => {});
        refuse(() => page.save('new_1', 'saved'));
        refuse(function () {
            page.save('new_1', 'saved');
            page.type('new_1', 'saved, and typed on');
        });
        assert.deepEqual(restored, ['new', 'saved', 'saved, and typed on']);
        assert.deepEqual([page.shown(), page.app.editing_notes.size, page.app.unsaved_bodies, page.sent()], [{}, 0, {}, []]);

        function refuse(change) {
            page.app.note_create_start({uid: 'new_1', body: 'new'});
            change();
            page.app.note_create_fail({uid: 'new_1', draft: {note_uid: null}, body: 'new', error: new Error('refused')});
        }
    });
    it('gives the field nothing of a deleted note, and leaves none on the server', async function () {
        const page = await make_list({});
        page.app.$refs.composer = {restore: () => assert.fail('it was deleted'), forget_files: () => {}};
        page.app.note_create_start({uid: 'new_1', body: 'new'});
        page.app.remove_note(page.note('new_1'));
        page.app.note_create_fail({uid: 'new_1', draft: {note_uid: null}, body: 'new'});
        assert.deepEqual([page.shown(), page.sent()], [{}, []]);
        page.app.note_create_start({uid: B, note_uid: B, body: 'with a file'});
        page.app.remove_note(page.note(B));
        page.app.note_create_fail({uid: B, draft: {note_uid: B}, body: 'with a file'});
        await pause();
        assert.deepEqual([page.shown(), page.sent()], [{}, [`DELETE ${B}`]]);
    });
    it('gives the field the text of a note that was deleted before it was sent', async function () {
        const page = await make_list({[B]: ''});
        const restored = [];
        page.app.$refs.composer = {restore: v => restored.push(v.body), forget_files: () => {}};
        page.app.remove_note(page.note(B));
        await pause();
        page.app.note_create_start({uid: B, note_uid: B, body: 'new'});
        await page.answer(`DELETE ${B}`);
        page.app.note_create_fail({uid: B, draft: {note_uid: B}, body: 'new'});
        assert.deepEqual(restored, ['new']);
    });
    it('keeps the text of a new note till the server has it', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'new_1', body: 'new'});
        assert.deepEqual(page.app.unsaved_bodies, {new_1: 'new\n'});
        page.app.remove_note(page.note('new_1'));
        assert.deepEqual(page.app.unsaved_bodies, {});
        page.app.note_create_start({uid: 'new_2', body: 'newer'});
        page.app.note_create_done({uid: 'new_2', note_uid: B, body: 'newer'});
        assert.deepEqual(page.app.unsaved_bodies, {});
    });
    it('offers what was typed in tabs that are gone, and forgets what the server has', async function () {
        const page = make_page('index');
        page.left.push(
            {tab_uid: 'one', at: 1, note_uid: null, body: 'half a note'},
            {tab_uid: 'one', at: 1, note_uid: A, body: 'first and more'},
            {tab_uid: 'two', at: 2, note_uid: null, body: 'second'},
            {tab_uid: 'two', at: 2, note_uid: A, body: 'first'},
            {tab_uid: 'two', at: 2, note_uid: 'gone', body: 'of a note that is gone'},
            {tab_uid: 'three', at: 3, note_uid: A, body: 'second'}, // as another note has it
            {tab_uid: 'four', at: 4, note_uid: A, body: ''},
            {tab_uid: 'four', at: 4, note_uid: 'gone', body: ''},
        );
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'first', [B]: 'second'}));
        assert.deepEqual(page.failures(), ['Not saved: “half a note”', 'Not saved: “first and more”', 'Not saved: “of a note that is gone”', 'Not saved: “second”', 'Not saved: a note without text']);
        assert.deepEqual(page.taken, ['second', 'first', '']);
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'first', [B]: 'second'}));
        assert.equal(page.taken.length, 3); // once for a page
    });
    it('shows what was typed in a tab that is gone in its note, or in the field', async function () {
        const page = make_page('index');
        const seen = [];
        page.app.$refs = {
            composer: {show_body: v => seen.push(`field: ${v}`)},
            list: {restart: () => seen.push('whole list'), scroll_to: async v => seen.push(v), focus_editor: v => seen.push(`caret: ${v}`)},
        };
        page.left.push(
            {tab_uid: 'one', at: 1, note_uid: null, body: 'half a note'},
            {tab_uid: 'one', at: 1, note_uid: 'gone', body: 'of a note that is gone'},
            {tab_uid: 'one', at: 1, note_uid: A, body: 'first and more'},
            {tab_uid: 'two', at: 2, note_uid: A, body: 'first and less'},
        );
        page.app.note_query = 'second';
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'first', [B]: 'second'}));
        await page.retry('Not saved: “half a note”');
        await page.retry('Not saved: “of a note that is gone”');
        await page.retry('Not saved: “first and more”');
        assert.deepEqual(seen, ['field: half a note', 'field: of a note that is gone', 'whole list', A, `caret: ${A}`]);
        assert.equal(page.app.note_query, '');
        assert.equal(page.app.editing_notes.get(A).body, 'first and more');
        await assert.rejects(page.retry('Not saved: “first and less”'), /Another text is open in this note/);
        assert.deepEqual(page.taken, ['half a note', 'of a note that is gone', 'first and more']);
    });
    it('offers the text of an open editor whose note is gone', async function () {
        const page = make_page('index', {'notes.edited_bodies': JSON.stringify({[A]: 'first and more', [B]: 'second and more', new_1: 'third'})});
        const shown = [];
        page.app.$refs = {composer: {show_body: v => shown.push(v)}};
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'first', [C]: 'third'}));
        assert.deepEqual(page.failures(), ['Not saved: “second and more”']);
        await page.retry('Not saved: “second and more”');
        assert.deepEqual(shown, ['second and more']);
        assert.deepEqual(page.app.unsaved_bodies, {[A]: 'first and more'});
    });
    it('leaves alone an editor that was just opened', async function () {
        const page = await make_list({[A]: 'first'});
        page.app.edit_note(page.note(A));
        await page.app.offer_left_texts();
        assert.equal(page.app.editing_notes.has(A), true);
    });
    it('knows the page of a note when the server has made it', async function () {
        const page = await make_list({});
        page.app.note_create_start({uid: 'new_1', body: 'new'});
        assert.equal(page.note('new_1').prefix, null);
        page.app.note_create_done({uid: 'new_1', note_uid: B, body: 'new'});
        assert.equal(page.note(B).prefix, `/r/${B}/`);
        page.app.note_create_start({uid: C, note_uid: C, body: 'with a file'}); // made for it before
        assert.equal(page.note(C).prefix, `/r/${C}/`);
    });
    it('shows a file added to a note whose text is being typed', async function () {
        const page = await make_list({[A]: 'first'});
        page.type(A, 'typed so far');
        page.app.refresh();
        await page.answer('GET notes', list({[A]: ['first', 'shot.png']}));
        assert.equal(page.shown()[A], 'first + shot.png');
        assert.equal(page.app.editing_notes.get(A).body, 'typed so far');
    });
    it('keeps a text on its way whose note was deleted elsewhere', async function () {
        const page = await make_list({[A]: 'first', [B]: 'other'});
        page.save(A, 'second');
        page.app.refresh();
        await page.answer('GET notes', list({[B]: 'other'}));
        assert.equal(page.shown()[A], 'second');
        await page.fail(`PATCH ${A} second`, 404);
        assert.equal(page.app.editing_notes.get(A).body, 'second');
        assert.ok(A in page.shown());
    });
    it('takes the notes from the list when the Back button has brought the page back', async function () {
        const page = await make_list({[A]: 'first'});
        page.save(A, 'second');
        await pause();
        page.app.pageshow_window({persisted: true});
        await page.answer('GET notes', list({[A]: 'saved on the next page'}));
        await page.answer(`PATCH ${A} second`);
        assert.equal(page.shown()[A], 'saved on the next page');
    });
    it('knows the jobs by the newest answer', () => check_jobs(make_list({[A]: 'first'})));
    it('tells that the jobs did not load, till they do', () => check_failed_jobs(make_list({[A]: 'first'})));
    it('keeps the filter #hearted over a reload, and has its notes before their hearts', async function () {
        const texts = {[A]: ['loved', 'song.mp3', HEARTS_PATH], [B]: ['plain', 'song.mp3'], [C]: ['silent', HEARTS_PATH]};
        for (const [filter, uids] of [['notes.selected_tags', [A]], ['notes.excluded_tags', [C, B]]]) {
            const page = await make_list(texts, {[filter]: '["#hearted","#gone"]'});
            assert.deepEqual(page.sent(), [GET_HEARTS]);
            check();
            page.app.refresh();
            await page.answer('GET notes', list(texts));
            check();
            await page.answer(GET_HEARTS, JSON.stringify({tracks: {'song.mp3': {hearts: [{}]}}}));
            await page.answer(GET_HEARTS, JSON.stringify({tracks: {'song.mp3': {hearts: [{}]}}}));
            check();

            function check() {
                assert.deepEqual([...page.app.selected_tags, ...page.app.excluded_tags], ['#hearted']);
                assert.deepEqual(Array.from(page.app.filtered_notes, v => v.uid), uids);
            }
        }
    });
    it('goes by the hearts once they are there', async function () {
        const page = await make_list({[A]: ['loved', 'song.mp3', HEARTS_PATH]}, {'notes.selected_tags': '["#hearted"]'});
        await page.fail(GET_HEARTS);
        assert.deepEqual(page.failures(), ['The hearts did not load']);
        assert.equal(page.app.filtered_notes.length, 1);
        page.app.refresh_hearts();
        await pause();
        await page.answer(GET_HEARTS, JSON.stringify({tracks: {'song.mp3': {hearts: []}}}));
        assert.equal(page.app.filtered_notes.length, 0);
    });
    it('says that no note matches only when the notes are there', async function () {
        const page = make_page('index', {'notes.selected_tags': '["#gone"]'});
        page.app.refresh();
        assert.equal(page.app.has_no_match, false);
        await page.fail('GET notes');
        assert.equal(page.app.has_no_match, false);
        page.app.refresh();
        await page.answer('GET notes', list({[A]: 'first'}));
        assert.equal(page.app.has_no_match, false); // no note has the tag: the filter is gone
        page.app.note_query = 'nowhere';
        assert.equal(page.app.has_no_match, true);
        assert.equal((await make_list({})).app.has_no_match, false); // nor is one looked for
    });
});

describe('the page of a note', function () {
    it('sends its texts one after another, and tells only of the last', async function () {
        const page = await make_note_page('first');
        page.save(A, 'second');
        page.save(A, 'third');
        await pause();
        assert.deepEqual(page.sent(), [`PATCH ${A} second`]);
        await page.fail(`PATCH ${A} second`);
        assert.deepEqual(page.failures(), []);
        await page.fail(`PATCH ${A} third`);
        assert.deepEqual(page.failures(), ['The note was not saved']);
        assert.equal(page.app.editing_notes.get(A).body, 'third');
    });
    it('leaves a text that is too long in its editor, and shows and sends nothing of it', () => check_too_long(make_note_page('first'), 'The note was not saved'));
    it('shows a saved text at once, and no older one after it', async function () {
        const page = await make_note_page('first');
        page.app.refresh();
        page.save(A, 'second');
        await pause();
        await page.answer(`PATCH ${A} second`);
        assert.equal(page.shown()[A], 'second');
        await page.answer(`GET ${A}`, note(A, 'first'));
        await page.answer('GET notes', list({[A]: 'first'}));
        assert.equal(page.shown()[A], 'second');
        await page.answer(`GET ${A}`, note(A, 'from the phone'));
        await page.answer('GET notes', list({[A]: 'from the phone'}));
        assert.equal(page.shown()[A], 'from the phone');
    });
    it('never puts an older answer in the place of a newer one, nor tells that it failed', async function () {
        const page = await make_note_page('first');
        page.app.refresh();
        page.app.refresh();
        page.app.refresh();
        for (const [text, i] of [['newest', 2], ['older', 1]]) {
            await page.answer(`GET ${A}`, note(A, text), i);
            await page.answer('GET notes', list({[A]: text}), i);
        }
        await page.fail(`GET ${A}`);
        assert.equal(page.shown()[A], 'newest');
        assert.deepEqual(page.failures(), []);
        page.app.refresh();
        await page.fail(`GET ${A}`);
        assert.deepEqual(page.failures(), ['The note did not load']);
    });
    it('is left when its note is gone already', async function () {
        const page = await make_note_page('first');
        page.app.remove_note(page.note(A));
        await pause();
        await page.fail(`DELETE ${A}`, 404);
        await page.answer('GET notes', list({}));
        assert.deepEqual(page.failures(), []);
        assert.equal(page.location.href, '/');
    });
    it('offers what was typed into it in tabs that are gone', async function () {
        const page = make_page('note');
        const seen = [];
        page.app.$refs = {card: {focus_editor: () => seen.push('caret')}};
        page.left.push(
            {tab_uid: 'one', at: 1, note_uid: null, body: 'half a note'},
            {tab_uid: 'one', at: 1, note_uid: A, body: 'first and more'},
            {tab_uid: 'one', at: 1, note_uid: B, body: 'second and more'},
            {tab_uid: 'two', at: 2, note_uid: A, body: 'first'},
        );
        page.app.refresh();
        await page.answer(`GET ${A}`, note(A, 'first'));
        await page.answer('GET notes', list({[A]: 'first', [B]: 'second'}));
        assert.deepEqual([page.failures(), page.taken], [['Not saved: “first and more”'], ['first']]);
        await page.retry('Not saved: “first and more”');
        assert.equal(page.app.editing_notes.get(A).body, 'first and more');
        assert.deepEqual(seen, ['caret']);
    });
    it('shows the notes that link to it', async function () {
        const page = await make_note_page('first', {[B]: `see /r/${A}`});
        const shown = page.app.decorated_note;
        assert.deepEqual(Array.from(shown.backlinks, v => v.uid), [B]);
    });
    it('knows the jobs by the newest answer', () => check_jobs(make_note_page('first')));
    it('tells that the jobs did not load, till they do', () => check_failed_jobs(make_note_page('first')));
    it('plays a sound or a film, in the place of YouTube, till that file is deleted', async function () {
        const page = await make_note_page('first');
        page.app.refresh();
        await page.answer(`GET ${A}`, note(A, 'first', 'song.mp3', 'film.mp4'));
        await page.answer('GET notes', list({[A]: 'first'}));
        const played = [];
        page.app.$nextTick = async function () {
            page.app.$refs.media = {play: async () => played.push(page.app.playing_file.path)};
        };
        page.app.youtube_player = {id: 'x'};
        const [song, film] = page.app.note.files;
        await page.app.play_file(page.app.note, song);
        await page.app.play_file(page.app.note, film);
        assert.deepEqual(played, ['song.mp3', 'film.mp4']);
        assert.equal(page.app.youtube_player, null);
        page.app.remove_note_file(page.app.note, film);
        await page.answer(`DELETE ${A}/files/film.mp4`);
        await page.answer(`GET ${A}`, note(A, 'first', 'song.mp3'));
        await page.answer('GET notes', list({[A]: 'first'}));
        assert.equal(page.app.playing_file, undefined);
        await page.app.play_file(page.app.note, song);
        page.app.play_youtube(page.app.note, {id: 'x'});
        assert.equal(page.app.playing_file, undefined);
    });
    it('hears no more of a song that is played no more', async function () {
        const page = await make_note_page('first');
        page.app.refresh();
        await page.answer(`GET ${A}`, note(A, 'first', 'song.mp3', 'film.mp4'));
        await page.answer('GET notes', list({[A]: 'first'}));
        page.app.$nextTick = async function () {
            page.app.$refs.media = page.app.playing_file ? {play: async () => {}} : null;
        };
        const [song, film] = page.app.note.files;
        const broken = {error: {code: 2, message: ''}, duration: 180};
        await page.app.play_file(page.app.note, song);
        await page.app.play_file(page.app.note, film);
        await page.app.error_media({target: broken});
        assert.equal(page.app.playing_file, film);
        await page.app.play_file(page.app.note, {path: 'gone.mp3', url: '/gone.mp3'}); // tried again, but deleted before
        await page.app.error_media({target: broken});
        assert.deepEqual(page.failures(), []);
    });
});

describe('the corner of the notes pages', function () {
    // By the rules of CSS an element can stand clear only of what comes before it.
    for (const name of ['index.html', 'note.html']) {
        it(`has the list of uploads after the players and before the messages in ${name}`, function () {
            const text = fs.readFileSync(`${__dirname}/${name}`, 'utf8');
            const players = ['<mini-player', 'class="youtube-player"'].filter(v => text.includes(v));
            const places = [...players, '<uploads-panel', '<failures-panel'].map(v => text.indexOf(v));
            assert.equal(players.length, name === 'index.html' ? 2 : 1);
            assert.ok(places.every(v => v !== -1));
            assert.deepEqual(places, places.toSorted((a, b) => a - b));
        });
    }
    // A browser keeps a place for as long as it has room there: one that has room always is kept over a player for
    // good. Of the places after the fifth a browser need not know.
    for (const name of ['css/theme.css', 'js/components/failures-panel.js']) {
        it(`has a player or the list at an edge of every place in ${name}`, function () {
            const text = fs.readFileSync(`${__dirname}/${name}`, 'utf8');
            const [, list] = text.match(/position-try-fallbacks: ([^;]+);/);
            const places = list.split(', ');
            assert.ok(places.length <= 5, list);
            for (const place of places) {
                const [, rules] = text.match(new RegExp(`@position-try ${place} \\{([^}]*)\\}`));
                assert.match(rules, /(?:top|left|right|bottom): [^;]*anchor\(/, place);
            }
        });
    }
});

async function check_too_long(promise, title)
{
    const page = await promise;
    page.type(A, `long\n${'a'.repeat(1024*1024)}`);
    const editor = page.app.editing_notes.get(A);
    page.app.save_note_edit(page.note(A));
    assert.equal(page.app.editing_notes.get(A), editor); // not one made anew, which has no caret
    await pause();
    assert.deepEqual([page.sent(), page.shown(), page.failures()], [[], {[A]: 'first'}, [title]]);
    assert.equal(page.app.editing_notes.get(A), editor);

    // Made shorter, it is saved, and the message goes.
    editor.body = 'long';
    page.app.save_note_edit(page.note(A));
    await pause();
    await page.answer(`PATCH ${A} long`);
    assert.deepEqual([page.shown(), page.failures(), page.app.editing_notes.size], [{[A]: 'long'}, [], 0]);
}

async function check_jobs(promise)
{
    const page = await promise;
    page.mounted();
    page.hear_of_jobs();
    await pause();
    assert.deepEqual(page.sent(), ['GET jobs']);
    await page.answer('GET jobs', {items: []});
    page.app.refresh_jobs();
    page.app.refresh_jobs();
    await page.answer('GET jobs', {items: [{uid: 'j1', bucket: 'finished'}]}, 1);
    await page.answer('GET jobs', {items: [{uid: 'j1', bucket: 'active'}]});
    assert.deepEqual(Array.from(page.app.jobs, v => v.bucket), ['finished']);
}

async function check_failed_jobs(promise)
{
    const page = await promise;
    page.app.refresh_jobs();
    page.app.refresh_jobs();
    await page.answer('GET jobs', {items: []}, 1);
    await page.fail('GET jobs');
    assert.deepEqual(page.failures(), []); // newer ones are shown
    page.app.refresh_jobs();
    await page.fail('GET jobs');
    assert.deepEqual(page.failures(), ['The jobs did not load']);
    page.app.refresh_jobs();
    await page.answer('GET jobs', {items: []});
    assert.deepEqual(page.failures(), []);
}

// `stored`: what the browser has kept for the page, by its key.
async function make_list(texts, stored)
{
    const page = make_page('index', stored);
    page.app.refresh();
    await page.answer('GET notes', list(texts));
    return page;
}

async function make_note_page(text, other_texts = {})
{
    const page = make_page('note');
    page.app.refresh();
    await page.answer(`GET ${A}`, note(A, text));
    await page.answer('GET notes', list({[A]: text, ...other_texts}));
    return page;
}

// uid → its text, or [its text, …the names of its files]. The newest note is the first, as the server sends them.
function list(texts)
{
    return {items: Object.keys(texts).sort().reverse().map(v => note(v, ...[texts[v]].flat()))};
}

function note(uid, text, ...paths)
{
    return {uid, body: `${text}\n`, files: paths.map(v => ({path: v}))};
}

function make_page(name, stored = {})
{
    const failures = new Map();
    const left = []; // what was typed in tabs that are gone
    const taken = [];
    const requests = []; // without an answer yet
    let options;
    const page = vm.createContext({
        AbortSignal,
        Blob,
        BroadcastChannel: class {
            addEventListener() {
            }
            postMessage() {
            }
            removeEventListener() {
            }
        },
        URL,
        Vue: {
            createApp: function (value) {
                options = value;
                return {component: () => {}, mixin: () => {}};
            },
        },
        clearTimeout,
        setTimeout: setImmediate,
        axios: Object.assign(request, {
            delete: (url, more) => request({...more, method: 'delete', url}),
            get: (url, more) => request({...more, method: 'get', url}),
            patch: (url, data, more) => request({...more, method: 'patch', url, data}),
        }),
        console: {error: () => {}, warn: () => {}},
        document: {addEventListener: () => {}, querySelector: () => ({content: ''})},
        failures_add: v => failures.set(v.key, v),
        failures_remove: v => failures.delete(v),
        fetch: async () => ({type: 'basic'}),
        history: {},
        localStorage: {getItem: v => stored[v] ?? null, setItem: () => {}},
        navigator: {},
        sessionStorage: {getItem: v => stored[v] ?? null, setItem: () => {}},
        window: {addEventListener: () => {}, location: {pathname: `/r/${A}/`}, scrollTo: () => {}},
    });
    for (const v of ['utils', 'typed-texts', 'apis', 'in-turn', 'hearts', 'check-note-text']) {
        vm.runInContext(fs.readFileSync(`${__dirname}/js/${v}.js`, 'utf8'), page);
    }
    page.scroll_anchor_hold = function () {};
    page.typed_find_left = async function () {
        return [...left];
    };
    page.typed_take = async function ({body}) {
        taken.push(body);
        return body;
    };
    page.api_jobs_events = function (fn) {
        out.hear_of_jobs = fn;
    };
    vm.runInContext(fs.readFileSync(`${__dirname}/${name}.html`, 'utf8').match(/<script>\n((?:const NOTE_UID|const app)[^]*?)<\/script>/)[1], page);
    const app = make_instance(options);
    const out = {
        app,
        left,
        requests,
        taken,
        mounted: () => options.mounted.call(app),
        sent: () => requests.map(v => v.what),
        failures: () => Array.from(failures.values(), v => v.title),
        retry: v => Array.from(failures.values()).find(vv => vv.title === v).retry(),
        location: page.window.location,
        // `i`, when several alike wait: 0 for the one that was asked for first.
        answer: async function (what, data = '', i = 0) {
            take(what, i).resolve({headers: {}, data});
            await pause();
        },
        fail: async function (what, status = 0) {
            take(what).reject(status ? {response: {status}} : {isAxiosError: true});
            await pause();
        },
        note: v => (app.notes.find(vv => vv.uid === v) || app.note),
        // uid → its text and the names of its files
        shown: function () {
            const notes = (name === 'index') ? app.notes : [app.note];
            return Object.fromEntries(notes.map(v => [v.uid, [v.body.trim(), v.files.map(vv => vv.path).join(', ')].filter(Boolean).join(' + ')]));
        },
        type: function (uid, text) {
            app.edit_note(out.note(uid));
            app.editing_notes.get(uid).body = text;
        },
        save: function (uid, text) {
            out.type(uid, text);
            app.save_note_edit(out.note(uid));
        },
    };
    return out;

    function request({method, url, data, timeout}) {
        const where = url.replace('/api/v1/notes/', '').replace('/api/v1/', '');
        const what = [method.toUpperCase(), where, data?.body].filter(Boolean).join(' ');
        return new Promise((resolve, reject) => requests.push({what, timeout, resolve, reject}));
    }

    function take(what, i = 0) {
        const found = requests.filter(v => v.what === what)[i];
        assert.ok(found, `${what} is not among ${JSON.stringify(requests.map(v => v.what))}`);
        requests.splice(requests.indexOf(found), 1);
        return found;
    }
}

// What Vue makes of a component, without the page.
function make_instance({data, computed, methods})
{
    return new Proxy({...data(), $nextTick: async () => {}, $refs: {}}, {
        get: function (values, name, instance) {
            return computed?.[name] ? computed[name].call(instance) : (methods[name]?.bind(instance) ?? values[name]);
        },
    });
}

// Till all that follows from an answer is done.
function pause()
{
    return new Promise(v => setTimeout(v, 1));
}
