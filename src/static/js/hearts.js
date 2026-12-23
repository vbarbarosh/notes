// The hearts given to the tracks of a note, kept in a file of the note:
// {version: 1, tracks: {'song.mp3': {sha256, hearts: [{at, position}]}}}. More
// than one page may write that file: another tab, another device.

const HEARTS_PATH = 'apps/mini-player/hearts.json';
const HEARTS_TIMEOUT_MS = 30000; // one without an answer would hold up all after it
const HEARTS_KEEPALIVE_MAX_BYTES = 60000; // browsers send 64 KB at most for a page that is gone

// Tells the other tabs the uid of a note whose hearts have changed.
const hearts_channel = new BroadcastChannel('hearts');

// The list of its files tells, before the hearts are loaded, that a note has some.
function has_hearts_file({files})
{
    return (files || []).some(v => v.path === HEARTS_PATH);
}

// The hearts of a note, null when it has none. Fails when they cannot be known.
function hearts_load(note_uid)
{
    return in_turn(`hearts:${note_uid}`, () => hearts_read(note_uid));
}

// Adds a heart to what the note holds now, and gives all its hearts.
function hearts_save(item)
{
    const {note_uid} = item;
    return in_turn(`hearts:${note_uid}`, async function () {
        const out = hearts_add(await hearts_read_to_change(note_uid), item);
        await api_notes_put_file({note_uid, path: HEARTS_PATH, file: blob_from_hearts(out), timeout: HEARTS_TIMEOUT_MS});
        hearts_channel.postMessage(note_uid);
        return out;
    });
}

// The page is on its way out: there is no time to read the hearts before they are
// written, `hearts` is all that is known of them.
function hearts_put_last(note_uid, hearts)
{
    const file = blob_from_hearts(hearts);
    const form = new FormData();
    form.append('file', file);
    fetch(api_note_file_url(note_uid, HEARTS_PATH), {method: 'PUT', body: form, keepalive: (file.size <= HEARTS_KEEPALIVE_MAX_BYTES)}).catch(e => console.warn('Hearts not saved:', e));
}

// `hearts` with one more, given to the track at `file_path`. One that was sent
// before may be there already, for its answer can be lost on the way: it is not
// added again.
function hearts_add(hearts, {file_path, sha256, heart, is_sent})
{
    const tracks = hearts?.tracks || {};
    const track = tracks[file_path] || {hearts: []};
    if (is_sent && track.hearts.some(v => (v.at === heart.at) && (v.position === heart.position))) {
        return hearts;
    }
    const updated = {...track, sha256: sha256 || track.sha256 || null, hearts: [...track.hearts, heart]};
    return {...hearts, version: 1, tracks: {...tracks, [file_path]: updated}};
}

function blob_from_hearts(hearts)
{
    return new Blob([JSON.stringify(hearts)], {type: 'application/json'});
}

async function hearts_read(note_uid)
{
    let text;
    try {
        text = await http_get_utf8(api_note_file_url(note_uid, HEARTS_PATH), {timeout: HEARTS_TIMEOUT_MS});
    }
    catch (error) {
        if (error.response?.status === 404) {
            return null;
        }
        throw error;
    }
    if (!text.trim()) {
        return null;
    }
    const out = hearts_parse(text);
    if (!out) {
        throw Object.assign(new Error(`The hearts of the note ${note_uid} are damaged: ${HEARTS_PATH}`), {is_damaged: true});
    }
    return out;
}

// null when the text is no such file.
function hearts_parse(text)
{
    try {
        const hearts = JSON.parse(text);
        return Object.values(hearts.tracks).every(v => Array.isArray(v.hearts)) ? hearts : null;
    }
    catch {
        return null;
    }
}

// A damaged file is kept under another name before a new one is written in its
// place.
async function hearts_read_to_change(note_uid)
{
    try {
        return await hearts_read(note_uid);
    }
    catch (error) {
        if (!error.is_damaged) {
            throw error;
        }
    }
    const destination = `apps/mini-player/hearts.broken-${Date.now()}.json`;
    await api_notes_move_file({note_uid, path: HEARTS_PATH, destination, timeout: HEARTS_TIMEOUT_MS});
    failures_remove('hearts'); // that they did not load
    failures_add({key: `hearts:${note_uid}`, title: 'The hearts given before are damaged', error: new Error(`They are kept in the note ${note_uid}, in ${destination}`)});
    return null;
}
