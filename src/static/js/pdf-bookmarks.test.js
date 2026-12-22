const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// pdf-bookmarks.js is a classic script: its functions become properties of the context.
const page = vm.createContext({});
vm.runInContext(fs.readFileSync(`${__dirname}/pdf-bookmarks.js`, 'utf8'), page);

describe('pdf_bookmarks_merge', function () {
    it('keeps the marks two tabs made', function () {
        const synced = page.pdf_bookmarks_index_by_id([make_mark('a')]);
        const {bookmarks, is_changed} = page.pdf_bookmarks_merge([make_mark('b'), make_mark('a')], [make_mark('c'), make_mark('a')], synced);
        assert.deepEqual(ids(bookmarks), ['a', 'b', 'c']);
        assert.equal(is_changed, true);
    });
    it('changes nothing when nothing changed there', function () {
        const synced = page.pdf_bookmarks_index_by_id([make_mark('a')]);
        const own = [make_mark('b'), make_mark('a')];
        const {bookmarks, is_changed} = page.pdf_bookmarks_merge(own, [make_mark('a')], synced);
        assert.deepEqual(ids(bookmarks), ['a', 'b']);
        assert.equal(is_changed, false);
    });
    it('takes away what was removed there, and leaves out what was removed here', function () {
        const synced = page.pdf_bookmarks_index_by_id([make_mark('a'), make_mark('b'), make_mark('c')]);
        const {bookmarks} = page.pdf_bookmarks_merge([make_mark('a'), make_mark('c')], [make_mark('a'), make_mark('b')], synced);
        assert.deepEqual(ids(bookmarks), ['a']);
    });
    it('keeps a mark changed here, also when it was changed or removed there', function () {
        const synced = page.pdf_bookmarks_index_by_id([make_mark('a'), make_mark('b')]);
        const own = [make_mark('a', 'here'), make_mark('b', 'here')];
        const {bookmarks} = page.pdf_bookmarks_merge(own, [make_mark('a', 'there')], synced);
        assert.deepEqual(Array.from(bookmarks, v => [v.id, v.text]), [['a', 'here'], ['b', 'here']]);
    });
    it('changes the object the page holds: it is drawn and edited there', function () {
        const synced = page.pdf_bookmarks_index_by_id([make_mark('a')]);
        const own = [make_mark('a')];
        const {bookmarks, is_changed} = page.pdf_bookmarks_merge(own, [make_mark('a', 'there')], synced);
        assert.equal(bookmarks[0], own[0]);
        assert.equal(own[0].text, 'there');
        assert.equal(is_changed, true);
    });
    it('takes everything stored when the file was never read', function () {
        const {bookmarks} = page.pdf_bookmarks_merge([make_mark('b')], [make_mark('a')], new Map());
        assert.deepEqual(ids(bookmarks), ['a', 'b']);
    });
    it('knows a mark again after it was stored and read', function () {
        const drawn = {...make_mark('a'), kind: 'draw', strokes: [[{x: .1, y: .2}, {x: .3, y: .4}]], createdAt: new Date('2026-12-22T10:00:00Z')};
        const read = JSON.parse(JSON.stringify(page.pdf_bookmark_plain(drawn)));
        read.createdAt = new Date(read.createdAt);
        const {is_changed} = page.pdf_bookmarks_merge([drawn], [read], page.pdf_bookmarks_index_by_id([drawn]));
        assert.equal(is_changed, false);
    });
});

function make_mark(id, text = 'text')
{
    return {id, page: 1, rects: {1: [{x: .1, y: .1, w: .2, h: .02}]}, text, createdAt: null};
}

function ids(bookmarks)
{
    return Array.from(bookmarks, v => v.id).sort();
}
