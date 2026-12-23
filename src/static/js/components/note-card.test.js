const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const UID = '20261201_100000';

// note-card.js is a classic script: the component is made here without a page, and what it calls is made up.
describe('note-card', function () {
    let card;
    let emitted;
    let failures;
    let page;
    let refusal; // the error, while what is asked for fails
    let started; // the names of the jobs that were asked for

    beforeEach(function () {
        emitted = [];
        failures = new Map();
        refusal = null;
        started = [];
        page = vm.createContext({
            api_jobs_confirm: answer,
            api_jobs_create: function ({job_name, note_uid}) {
                assert.equal(note_uid, UID);
                started.push(job_name);
                return answer({uid: `20261201_100001-${job_name}`, job_kind: (job_name === 'terminal') ? 'terminal' : undefined});
            },
            app: {component: (name, options) => card = make_card(options)},
            clipboard_read_pictures: answer,
            clipboard_write_text: answer,
            failures_add: v => failures.set(v.key, v),
            failures_remove: v => failures.delete(v),
            get_event_files: v => v.files,
            has_facebook_reel: () => false,
            is_audio_file: v => v.mime === 'audio/mpeg',
            is_image_file: v => v.mime === 'image/avif',
            is_video_file: v => v.mime === 'video/mp4',
            note_label: () => '“Songs”',
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/note-card.js`, 'utf8'), page);
    });

    it('starts a job', async function () {
        await card.start_job('youtube-mp3', 'Extract YouTube MP3');
        assert.deepEqual(started, ['youtube-mp3']);
        assert.deepEqual(emitted, ['refresh-jobs']);
        assert.deepEqual(told(), []);
    });
    it('tells that a job did not start, till it does', async function () {
        refusal = new Error('No room left on the disk');
        await card.start_job('youtube-mp3', 'Extract YouTube MP3');
        await card.start_job('youtube-video', 'Download YouTube video');
        assert.deepEqual(told(), ['Not started: Extract YouTube MP3: No room left on the disk', 'Not started: Download YouTube video: No room left on the disk']);
        assert.deepEqual(emitted, []);
        refusal = null;
        await try_again();
        assert.deepEqual(started, ['youtube-mp3', 'youtube-video', 'youtube-mp3']);
        assert.deepEqual(emitted, ['refresh-jobs']);
        assert.deepEqual(told(), ['Not started: Download YouTube video: No room left on the disk']);
    });
    it('opens the terminal that has started, at a second try as well', async function () {
        refusal = new Error('Network Error');
        await card.start_job('terminal', 'Open a terminal in this note');
        assert.deepEqual(emitted, []);
        refusal = null;
        await try_again();
        assert.deepEqual(emitted, ['open-terminal 20261201_100001-terminal', 'refresh-jobs']);
    });
    it('starts no job that is active already: only the answer to the first try was lost', async function () {
        refusal = new Error('Network Error');
        await card.start_job('youtube-mp3', 'Extract YouTube MP3');
        refusal = null;
        card.jobs = ['youtube-mp3', 'terminal'].map(v => ({uid: `x-${v}`, note_uid: UID, job_name: v, bucket: 'active'}));
        await try_again();
        await card.start_job('terminal', 'Open a terminal in this note');
        assert.deepEqual(started, ['youtube-mp3', 'terminal']); // of terminals there may be several
    });
    it('tells that a job was not confirmed, till it is', async function () {
        const job = {uid: 'x', job_name: 'youtube-mp3'};
        refusal = new Error('Network Error');
        await card.click_job_confirm(job);
        assert.deepEqual(told(), ['Not confirmed: youtube-mp3: Network Error']);
        assert.deepEqual(emitted, []);
        refusal = null;
        await try_again();
        assert.deepEqual(told(), []);
        assert.deepEqual(emitted, ['refresh-jobs']);
    });
    it('tells that nothing was copied, and does not mark the button', async function () {
        refusal = new Error('Write permission denied');
        const classes = new Set();
        await card.click_h2_copy({currentTarget: {classList: classes}});
        assert.deepEqual(told(), ['Not copied: “Songs”: Write permission denied']);
        assert.equal(classes.size, 0);
    });
    it('tells that nothing was pasted, till something is', async function () {
        refusal = new Error('There is no picture in the clipboard');
        await card.click_h2_paste();
        assert.deepEqual(told(), ['Nothing was pasted: There is no picture in the clipboard']);
        card.paste_note({files: []}); // words
        assert.equal(told().length, 1);
        card.paste_note({files: ['image.png']});
        assert.deepEqual(told(), []);
        assert.deepEqual(emitted, ['upload image.png']);
    });
    it('offers the pages of a note only when the server has made it', function () {
        card.note = {uid: UID, prefix: null, body: 'https://youtu.be/dQw4w9WgXcQ', files: [{path: 'a.pdf'}], youtube_items: [{}]};
        const keys = card.note_actions.map(v => v.key);
        assert.deepEqual(keys, ['youtube-play', 'youtube-thumbnails', 'youtube-mp3', 'youtube-video']);
        card.note = {...card.note, prefix: `/r/${UID}/`};
        assert.deepEqual(card.note_actions.map(v => v.key), [...keys, 'pdf', 'fs', 'api']);
    });
    it('leads to the note also when its uid is the name of a folder', function () {
        card.note = {uid: `${UID}-50% #1?`, prefix: '/r/x/', body: '', files: [{path: 'a.pdf'}], youtube_items: []};
        const uid = `${UID}-50%25%20%231%3F`;
        assert.deepEqual(card.note_actions.map(v => v.href), [`/pdf.html?note=${uid}`, `/fs.html?note=${uid}`, `/api/v1/notes/${uid}`]);
    });
    it('shows a uid without the name in it, which stands beside', function () {
        assert.equal(card.format_note_uid_date(`${UID}-50% #1?`), card.format_note_uid_date(UID));
        assert.match(card.format_note_uid_date(UID), /^2026-1[12]-\d\d \d\d:\d\d$/);
        assert.deepEqual(['my-plans', 'ideas', '99999999_999999-x', ''].map(v => card.format_note_uid_date(v)), ['my', 'ideas', card.format_note_uid_date('99999999_999999'), '']);
    });
    it('marks a file by its kind', function () {
        const files = [{path: 'a', mime: 'image/avif'}, {path: 'a', mime: 'audio/mpeg'}, {path: 'a', mime: 'video/mp4'}, {path: 'A.PDF'}, {path: 'a'}];
        assert.deepEqual(files.map(v => card.file_icon_class(v)), ['ti-photo', 'ti-music', 'ti-movie', 'ti-file-type-pdf', 'ti-file']);
    });
    it('hands on what goes wrong in a button chosen from the menu by the keyboard', async function () {
        refusal = new Error('unforeseen');
        card.matched_actions = [{key: 'x', run: answer}];
        await assert.rejects(card.keydown_action_query({key: 'Enter', preventDefault: () => {}}), /unforeseen/);
    });

    async function answer(value) {
        if (refusal) {
            throw refusal;
        }
        return value;
    }

    function told() {
        return Array.from(failures.values(), v => `${v.title}: ${v.error.message}`);
    }

    // As "Try again" of the message that has stood longest.
    function try_again() {
        return failures.values().next().value.retry();
    }

    // What Vue makes of the component, without the page.
    function make_card({data, computed, methods}) {
        const values = {
            ...data(),
            $emit: (name, ...args) => emitted.push([name, args.at(-1)?.uid || args.at(-1)].filter(Boolean).join(' ')),
            $refs: {},
            jobs: [],
            note: {uid: UID, body: '# Songs\n', files: []},
        };
        return new Proxy(values, {
            get: function (target, name, instance) {
                return target[name] ?? (computed[name] ? computed[name].call(instance) : methods[name]?.bind(instance));
            },
        });
    }
});
