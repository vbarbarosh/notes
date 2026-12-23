const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// notes-list.js is a classic script: the component is made here without a page.
describe('notes-list', function () {
    let list;
    let seen;

    beforeEach(function () {
        seen = [];
        const page = vm.createContext({
            app: {component: (name, options) => list = make_list(options)},
            window: {innerHeight: 800},
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/notes-list.js`, 'utf8'), page);
    });

    it('has the cards around a note at their real height before it goes there', async function () {
        await list.scroll_to('note_60');
        assert.deepEqual([list.near_uids.size, list.near_uids.has('note_40'), list.near_uids.has('note_80')], [41, true, true]);
        assert.equal(list.render_limit, 81);
        await list.scroll_to('note_2');
        assert.deepEqual([list.near_uids.size, list.near_uids.has('note_0'), list.near_uids.has('note_60')], [23, true, false]);
        assert.equal(list.render_limit, 81); // what is there stays
    });
    it('goes slowly to a note that is near, and at once to one that is not', async function () {
        await list.scroll_to('note_3');
        await list.scroll_to('note_60');
        await list.scroll_to('not_there');
        assert.deepEqual(seen, ['note_3 smooth center', 'note_60 instant center']);
    });
    it('puts the caret into the editor of a note, and leaves the page where it is', async function () {
        await list.scroll_to('note_3');
        list.focus_editor('note_3');
        list.focus_editor('not_there');
        assert.deepEqual(seen.slice(1), ['note_3 caret {"preventScroll":true}']);
    });

    // 100 notes, each 200 pixels high. A card is there after the next tick.
    function make_list({data, methods}) {
        const out = {...data(), ...methods, notes: Array.from({length: 100}, (v, i) => ({uid: `note_${i}`}))};
        out.$nextTick = async function () {
            for (const [i, {uid}] of out.notes.slice(0, out.render_limit).entries()) {
                out.note_refs[uid] = {
                    $el: {
                        getBoundingClientRect: () => ({top: i*200}),
                        scrollIntoView: v => seen.push(`${uid} ${v.behavior} ${v.block}`),
                    },
                    focus_editor: v => seen.push(`${uid} caret ${JSON.stringify(v)}`),
                };
            }
        };
        return out;
    }
});
