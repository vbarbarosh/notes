const assert = require('assert');
const cache_api_notes = require('./cache_api_notes');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const resolve_note = require('./resolve_note');

const UID = '20260718_120000';

describe('resolve_note', function () {
    let user_dir;

    beforeEach(async () => user_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-resolve-')));
    afterEach(() => fs.rm(user_dir, {recursive: true, force: true}));

    it('finds a note by its uid and by the whole name of its folder', async function () {
        await make_folders('20260717_120000', `${UID}-garden plan`);
        for (const v of [UID, `${UID}-garden plan`]) {
            assert.deepEqual(await resolve_note(user_dir, v), {uid: UID, root_name: `${UID}-garden plan`});
        }
        assert.deepEqual(await resolve_note(user_dir, '20260717_120000'), {uid: '20260717_120000', root_name: '20260717_120000'});
    });

    it('takes no other note for one that is not there', async function () {
        await make_folders(`${UID}-garden`, `${UID}-garden-copy`, '20260717_120000-old');
        for (const v of ['20260718', '20260718_12000', `${UID}-`, `${UID}-gard`, `${UID}-garden-`, '20260717_120000-o', '', '-', '.', '..', `../notes/${UID}-garden`, [UID], {}, null, 1]) {
            await assert.rejects(resolve_note(user_dir, v), {status: 404}, v);
        }
    });

    it('takes a hidden folder for no note, as the list does', async function () {
        await make_folders('.git', `.${UID}`, `.${UID}-garden`);
        for (const v of ['.git', `.${UID}`, `.${UID}-garden`, UID]) {
            await assert.rejects(resolve_note(user_dir, v), {status: 404}, v);
        }
    });

    it('says the same to somebody who has no notes yet', async function () {
        await assert.rejects(resolve_note(user_dir, UID), {status: 404, message: `Note not found: ${UID}`});
    });

    it('leaves a copy to its whole name when the note itself is gone', async function () {
        await make_folders(`${UID}-garden-copy`, `${UID}-garden-old`);
        await assert.rejects(resolve_note(user_dir, `${UID}-garden`), {status: 404});
        assert.equal((await resolve_note(user_dir, `${UID}-garden-old`)).root_name, `${UID}-garden-old`);
    });

    it('chooses none of several notes with one uid, and has the list made anew that told of one', async function () {
        const req = {user_dir};
        await cache_api_notes(req, null, async () => 'old');
        await make_folders(`${UID}-house`, `${UID}-garden`);
        await assert.rejects(resolve_note(user_dir, UID), function (error) {
            assert.equal(error.message, `Several notes have the uid ${UID}: ${UID}-garden, ${UID}-house`);
            return error.status !== 404; // a page that deletes a note takes that for done
        });
        assert.equal(await cache_api_notes(req, null, async () => 'new'), 'new');
    });

    async function make_folders(...names) {
        for (const v of names) {
            await fs.mkdir(path.join(user_dir, 'notes', v), {recursive: true});
        }
    }
});
