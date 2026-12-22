// The bookmarks of a PDF (highlights, regions, notes, pins and drawings), kept in
// a file beside it. More than one page may write that file: another tab, another
// device.

// A bookmark as the file holds it.
function pdf_bookmark_plain(bookmark)
{
    const rects = {};
    for (const [page, items] of Object.entries(bookmark.rects)) {
        rects[page] = items.map(v => ({x: v.x, y: v.y, w: v.w, h: v.h}));
    }
    return {
        id: bookmark.id,
        kind: bookmark.kind || 'text',
        page: bookmark.page,
        rects,
        text: bookmark.text || '',
        ...(bookmark.strokes ? {strokes: bookmark.strokes} : {}),
        createdAt: bookmark.createdAt,
    };
}

// Each bookmark as a text, by its id: to tell later which of them have changed.
function pdf_bookmarks_index_by_id(bookmarks)
{
    return new Map(bookmarks.map(v => [v.id, JSON.stringify(pdf_bookmark_plain(v))]));
}

// Puts together `own`, what a page holds, and `stored`, what the file holds now.
// `synced` is what the file held when the two last agreed, as given by
// pdf_bookmarks_index_by_id. What changed there comes in, what changed here
// stays. A bookmark removed on one side goes, unless this page has changed it.
// The objects of `own` stay the same ones: the page draws and edits them.
function pdf_bookmarks_merge(own, stored, synced)
{
    const stored_by_id = new Map(stored.map(v => [v.id, v]));
    const own_ids = new Set(own.map(v => v.id));
    const bookmarks = [];
    let is_changed = false;

    for (const bookmark of own) {
        const text = JSON.stringify(pdf_bookmark_plain(bookmark));
        const other = stored_by_id.get(bookmark.id);
        const is_changed_here = (text !== synced.get(bookmark.id));
        if (!is_changed_here && !other) {
            is_changed = true;
            continue;
        }
        if (!is_changed_here && (JSON.stringify(pdf_bookmark_plain(other)) !== text)) {
            is_changed = true;
            Object.assign(bookmark, other);
        }
        bookmarks.push(bookmark);
    }

    for (const bookmark of stored) {
        // One the page knew and does not hold any more was removed here.
        if (!own_ids.has(bookmark.id) && !synced.has(bookmark.id)) {
            is_changed = true;
            bookmarks.push(bookmark);
        }
    }

    return {bookmarks, is_changed};
}
