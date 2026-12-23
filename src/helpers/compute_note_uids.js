// The uid of each note, by the name of its folder: `<uid>` or `<uid>-<name>`. A uid leads to one
// folder only, for what is saved and deleted under it must be that note.
//
// Somebody who copies a folder makes two with one uid. It stays with the one whose name the others
// begin with, as `<uid>-old` begins with `<uid>`. The others go by their whole names, and so do all
// of them when there is no such one.
function compute_note_uids(root_names)
{
    const out = new Map();
    for (const [uid, names] of Map.groupBy(root_names, v => v.split('-')[0])) {
        const [first] = names.toSorted();
        const is_first_whole = names.every(v => v.startsWith(first));
        for (const name of names) {
            out.set(name, (is_first_whole && (name === first)) ? uid : name);
        }
    }
    return out;
}

module.exports = compute_note_uids;
