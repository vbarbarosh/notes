function waitcb(fn)
{
    return new Promise(function (resolve, reject) {
        fn(function (error, out) {
            error ? reject(error_from_json(error)) : resolve(out);
        });
    });
}

function wait_callback(fn)
{
    return new Promise(function (resolve, reject) {
        fn(function (error, out) {
            error ? reject(error_from_json(error)) : resolve(out);
        });
    });
}

function plural(n, singular, plural, zero, one)
{
    if (!n && typeof zero === 'string') {
        return zero;
    }
    if (n === 1 && typeof one === 'string') {
        return one;
    }
    return (n % 10 === 1 && n % 100 !== 11) ? singular.replaceAll('#', n) : plural.replaceAll('#', n);
}

function thumbnailer(url, params)
{
    if (window.location.origin === 'http://127.0.0.1:3000') {
        return urlmod('/thumbnailer', {u: url, ...params});
    }
    return url;
}

function css([val])
{
    const elem = document.createElement('STYLE');
    elem.innerHTML = val;
    const sm = document.querySelector('#smcss');
    sm.parentElement.insertBefore(elem, sm);
}

function html([val])
{
    document.write(val);
}

function vue_modal({template, value})
{
    let promise_shown = null;
    let promise_hidden = null;

    let promise_resolve;
    let promise_reject;
    let promise_destroyed_resolve;
    const promise = new Promise(function (resolve, reject) {
        promise_resolve = resolve;
        promise_reject = reject;
    });
    const promise_destroyed = new Promise(v => promise_destroyed_resolve = v);

    const app2 = Vue.createApp({
        template,
        provide: function () {
            return {modal: this};
        },
        data: function () {
            return {value};
        },
        methods: {
            hide: function () {
                if (promise_hidden) {
                    return this;
                }
                promise_shown = null;
                promise_hidden = new Promise(v => jQuery(this.$el).stop().fadeOut('fast', v));
                return this;
            },
            show: function () {
                if (promise_shown) {
                    return this;
                }
                promise_shown = new Promise(v => jQuery(this.$el).stop().fadeIn('fast', v));
                promise_hidden = null;
                autofocus(this.$el);
                return this;
            },
            show_if_pending: function () {
                return promise_resolve ? this.show() : undefined;
            },
            end: function (out) {
                // The only method which could be called several times.
                // Only the first call will be counted, though.
                if (!promise_resolve) {
                    return;
                }
                return this.return(out);
            },
            return: function (out) {
                return this.resolve(out);
            },
            return_if_exists: function (out) {
                if (promise_resolve) {
                    this.resolve(out);
                }
            },
            throw: function (error) {
                return this.reject(error);
            },
            resolve: function (out) {
                // This method should be called no more than one time
                promise_resolve(out);
                promise_resolve = null;
                promise_reject = null;
                jQuery(this.$el).fadeOut('fast', () => app2.unmount());
                return this;
            },
            reject: function (error) {
                // This method should be called no more than one time
                promise_reject(error);
                promise_reject = null;
                promise_resolve = null;
                jQuery(this.$el).fadeOut('fast', () => app2.unmount());
                return this;
            },
            promise: function () {
                return promise;
            },
            promise_destroyed: function () {
                return promise_destroyed;
            },
        },
        mounted: function () {
            // Case when a component calls `this.modal.hide()` from its `created` method.
            if (promise_hidden) {
                jQuery(this.$el).hide();
                return;
            }
            try {
                document.activeElement.blur();
            }
            catch {
            }
            jQuery(this.$el).hide().fadeIn('fast', () => autofocus(this.$el));
        },
        unmounted: function () {
            jQuery(app2._container).remove();
            if (promise_resolve) {
                promise_resolve();
                promise_resolve = null;
                promise_reject = null;
            }
            promise_destroyed_resolve(promise);
            promise_destroyed_resolve = null;
        },
    });
    for (const mixin of app._context.mixins) {
        app2.mixin(mixin);
    }
    for (const [key, value] of Object.entries(app._context.components)) {
        app2.component(key, value);
    }
    app2.config.errorHandler = app.config.errorHandler;
    app2.config.warnHandler = app.config.warnHandler;
    app2.config.productionTip = app.config.productionTip;
    return app2.mount(document.body.appendChild(document.createElement('DIV')));
}

function autofocus(parent)
{
    return jQuery(parent).addBack().find('[autofocus]a, [autofocus] a, [autofocus]button, [autofocus] button, [autofocus]input, [autofocus] input, [autofocus]textarea, [autofocus] textarea').filter(':visible').first().focus().select();
}

function m_blocking(fn)
{
    return function (...args) {
        return blocking(Promise.method(fn).apply(this, args));
    };
}

function m_modal_hide(fn)
{
    return function (...args) {
        this.modal.hide();
        return Promise.method(fn).apply(this, args).catch(error_handler).finally(this.modal.show_if_pending);
    };
}

/**
 * Hide modal while executing `fn`
 */
function m_modal_hide_nowarn(fn)
{
    return function (...args) {
        this.modal.hide();
        // http://bluebirdjs.com/docs/warning-explanations.html#warning-a-promise-was-created-in-a-handler-but-was-not-returned-from-it
        return Promise.method(fn).apply(this, args).return(null).finally(this.modal.show_if_pending);
    };
}

let blocking_status_counter = 0;
let blocking_counter = 0;
let blocking_modal = null;

function blocking(fn_or_promise)
{
    let status_uid;

    blocking_counter++;
    if (!blocking_modal) {
        blocking_modal = modal_blocking([]);
    }

    if (typeof fn_or_promise == 'function') {
        // Warning: a promise was created in a handler at http://127.0.0.1:3000/js/utils.js:155:34 but was not returned from it, see http://goo.gl/rRqMUw
        return Promise.method(fn_or_promise).call(null, status).then(v => v ?? null).finally(status_end).finally(blocking_end);
    }
    return Promise.resolve(fn_or_promise).finally(blocking_end);

    function status(message) {
        if (status_uid) {
            status_update(message);
        }
        else {
            status_begin(message);
        }
    }

    function status_begin(message) {
        status_uid = ++blocking_status_counter;
        blocking_modal.value.push({uid: status_uid, message});
    }

    function status_end() {
        const i = blocking_modal.value.findIndex(v => v.uid === status_uid);
        if (i !== -1) {
            blocking_modal.value.splice(i, 1);
        }
    }

    function status_update(message) {
        const item = blocking_modal.value.find(v => v.uid === status_uid);
        item.message = message;
    }
}

function blocking_end()
{
    if (--blocking_counter === 0) {
        // To be able to call `blocking` one after the other.
        // await blocking(api_xxx(placeholders));
        // await blocking(this.load_schedules());
        //
        // Wait for 250ms to eliminate flickering when one preloader
        // is closed and another, almost immediately, opened.
        setTimeout(function () {
            if (blocking_modal && blocking_counter === 0) {
                blocking_modal.end();
                blocking_modal = null;
            }
        }, 250);
    }
}


function urlmod(url, params)
{
    const tmp_url = new URL(url || '', 'xxx://___base___/');
    const tmp_search = tmp_url.searchParams;
    for (const [key, value] of Object.entries(params || {})) {
        switch (value) {
        case null:
        case undefined:
            tmp_search.delete(key);
            break;
        case true:
            tmp_search.set(key, 1);
            break;
        case false:
            tmp_search.set(key, 0);
            break;
        default:
            tmp_search.set(key, value);
            break;
        }
    }
    if (url && url[0] === '/') {
        return tmp_url.toString().replace(/^xxx:\/\/___base___/, '');
    }
    return tmp_url.toString().replace(/^xxx:\/\/___base___\//, '');
}

// After the Back button a browser shows the answer it has kept, however old it is: with
// 'no-cache' it asks the server first whether that has changed.
const HTTP_GET_OPTIONS = {adapter: 'fetch', fetchOptions: {cache: 'no-cache'}};

function http_get_json(url, options)
{
    return http_data(axios.get(url, {...HTTP_GET_OPTIONS, responseType: 'json', ...options}));
}

function http_get_utf8(url, options)
{
    return http_data(axios.get(url, {...HTTP_GET_OPTIONS, responseType: 'text', ...options}));
}

function http_head(url, options)
{
    return http_data(axios.head(url, {...HTTP_GET_OPTIONS, ...options}));
}

function http_post_json(url, body, options)
{
    return http_data(axios.post(url, body, {responseType: 'json', ...options}));
}

function http_post_utf8(url, body, options)
{
    return http_data(axios.post(url, body, {responseType: 'text', ...options}));
}

function http_put_json(url, body, options)
{
    return http_data(axios.put(url, body, {responseType: 'json', ...options}));
}

function http_patch_json(url, body, options)
{
    return http_data(axios.patch(url, body, {responseType: 'json', ...options}));
}

function http_delete(url, options)
{
    return http_data(axios.delete(url, {responseType: 'text', ...options}));
}

// const items = [];
// items.push({name: 'from', body: MAILGUN_FROM});
// items.push({name: 'to', body: to});
// items.push({name: 'subject', body: subject});
// items.push({name: 'text', body: text});
// items.push({name: 'attachment', body: fs_read_stream(__filename), options: {filename: 'hello.txt'}});
// return http_post_multipart(`${MAILGUN_BASE}/messages`, items, options);
function http_post_multipart(url, items, options)
{
    return http_multipart('post', url, items, options);
}

function http_put_multipart(url, items, options)
{
    return http_multipart('put', url, items, options);
}

function http_multipart(method, url, items, options)
{
    const form = new FormData();
    for (let i = 0, end = items.length; i < end; ++i) {
        const item = items[i];
        // Without this, all string vales (ordinary fields) will
        // be empty in _Chrome 59.0.3071.86 (Official Build) (64-bit)_
        if (item.options) {
            form.append(item.name, item.body, item.options);
        }
        else {
            form.append(item.name, item.body);
        }
    }
    return http_data(axios[method](url, form, options));
}

const HTTP_SESSION_CHECK_MS = 5000;

// What the server answered. The sign-in proxy in front of the app sends every
// request made without a session to its own page. After a POST the browser
// follows, and the page arrives as if the app had answered; after any other
// change it goes round until it gives up, as if there were no server.
async function http_data(promise)
{
    try {
        const {headers, data} = await promise;
        if (!String(headers['content-type']).startsWith('text/html')) {
            return data;
        }
    }
    catch (error) {
        if (error.response || !await is_signed_out()) {
            throw error;
        }
    }
    throw Object.assign(new Error('You are signed out. Open the notes in another tab, sign in there, then try again'), {is_signed_out: true});
}

async function is_signed_out()
{
    try {
        const response = await fetch('/api/v1/notes?limit=1', {
            cache: 'no-store',
            redirect: 'manual',
            signal: AbortSignal.timeout(HTTP_SESSION_CHECK_MS),
        });
        return response.type === 'opaqueredirect';
    }
    catch {
        return false;
    }
}





function px(v)
{
    return v ? `${v}px` : '0';
}

function pc(v)
{
    return v ? `${v*100}%` : '0';
}





function selrect(event, fn)
{
    const target = event.currentTarget;
    const s0 = target.getBoundingClientRect();
    const feedback = document.body.appendChild(document.createElement('DIV'));
    const r = {};
    feedback.setAttribute('class', 'fix yellow border o25 no-pointer-events');
    return new Promise(function (resolve) {
        dd({
            event,
            end: function () {
                feedback.remove();
                resolve();
            },
            update: function ({x, y, x0, y0}) {
                const s1 = target.getBoundingClientRect();
                const sx = s1.left - s0.left;
                const sy = s1.top - s0.top;
                r.x = r.left = Math.min(x, x0 + sx);
                r.y = r.top = Math.min(y, y0 + sy);
                r.w = r.width = Math.abs((x0 + sx) - x);
                r.h = r.height = Math.abs((y0 + sy) - y);
                r.right = r.left + r.width;
                r.bottom = r.top + r.height;
                feedback.style.top = px(r.top);
                feedback.style.left = px(r.left);
                feedback.style.width = px(r.width);
                feedback.style.height = px(r.height);
                fn(r);
            },
        });
    });
}

function is_rects_intersects(a, b)
{
    return a.top < b.bottom
        && b.top < a.bottom
        && a.left < b.right
        && b.left < a.right;
}

// https://stackoverflow.com/a/18157551
function rect_distance(x1, y1, x2, y2, px, py)
{
    var dx = Math.max(Math.min(x1, x2) - px, 0, px - Math.max(x1, x2));
    var dy = Math.max(Math.min(y1, y1) - py, 0, py - Math.max(y1, y2));
    return Math.sqrt(dx*dx + dy*dy);
}

function rects_closest(rects, x, y, r)
{
    let min = Number.MAX_VALUE;
    let out = -1;
    const rr = r*r;
    for (let i = 0, end = rects.length; i < end; ++i) {
        const rect = rects[i];
        const dd = rect_distance(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h, x, y);
        if (min > dd && dd <= rr) {
            min = dd;
            out = i;
        }
    }
    return out;
}





function format_bytes(bytes)
{
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    if (typeof bytes !== 'number' || Number.isNaN(bytes)) {
        return 'n/a';
    }
    if (!bytes) {
        return '0KB';
    }
    if (bytes < 1024) {
        return '1KB';
    }
    const i = parseInt(Math.floor(Math.log(bytes)/Math.log(1024)), 10);
    return `${(bytes/(1024**i)).toFixed(bytes > 1024*1024 ? 2 : 0)}${sizes[i]}`.replace(/\.00/, '.0');
}

function format_date(d)
{
    return d.getFullYear() + `/0${d.getMonth() + 1}/0${d.getDate()} 0${d.getHours()}:0${d.getMinutes()}:0${d.getSeconds()}`.replace(/0(\d\d)/g, '$1');
}

// https://stackoverflow.com/a/2901298
function format_thousands(x)
{
    return x.toString().replace(/\B(?<!\.\d*)(?=(\d{3})+(?!\d))/g, ',');
}

// Over plain HTTP a page has no clipboard, but the browser still copies what is selected in it.
async function clipboard_write_text(text)
{
    if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const focused_elem = document.activeElement;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.cssText = 'position:fixed;top:0;opacity:0'; // where it does not scroll the page
    document.body.append(textarea);
    textarea.select();
    const is_copied = document.execCommand('copy');
    textarea.remove();
    focused_elem.focus({preventScroll: true});
    if (!is_copied) {
        throw new Error('The browser did not copy it');
    }
}

async function clipboard_read_pictures()
{
    if (!navigator.clipboard) {
        throw new Error('Without HTTPS the browser does not hand it over. Click into the note and paste with the keyboard');
    }
    const out = [];
    for (const item of await navigator.clipboard.read()) {
        if (item.types.includes('image/png')) {
            out.push(new File([await item.getType('image/png')], 'image.png'));
        }
    }
    if (!out.length) {
        throw new Error('There is no picture in the clipboard');
    }
    return out;
}

// Plays a sound or a film, or tells why not; `retry` is what plays it again. One that ended
// because another was chosen, or that waits for a click, is no failure.
async function media_play(media, track, retry)
{
    failures_remove('play');
    if (media.error) {
        const {currentTime, duration} = media;
        media.load(); // the server may be back by now
        media.currentTime = (currentTime < duration) ? currentTime : 0; // Firefox puts one that broke off at its end
    }
    try {
        await media.play();
    }
    catch (error) {
        if (error.name === 'NotSupportedError') {
            await media_tell(track, 'It is damaged, or of a kind this browser does not play', retry);
        }
    }
}

// For the event `error` of one that plays. Where it did not even begin, `media_play` tells.
async function media_error(media, track, retry)
{
    if (Number.isNaN(media.duration)) {
        return;
    }
    const {code, message} = media.error; // some browsers give no message
    const reason = (code === MediaError.MEDIA_ERR_NETWORK)
        ? 'The connection broke off'
        : ['The browser stopped it', message].filter(Boolean).join(': ');
    await media_tell(track, reason, retry);
}

// To the browser a file that did not come is the same as one it cannot read.
async function media_tell({title, url}, reason, retry)
{
    const failure = {key: 'play', title: `Does not play: ${title}`};
    const error = await http_head(url).then(() => new Error(reason), e => e);
    if (error.response?.status === 404) {
        failures_add({...failure, error: new Error('It is no longer on the server')});
        return;
    }
    failures_add({...failure, error, retry});
}

function is_audio_file(file)
{
    return String(file.mime || '').startsWith('audio/')
        || /\.(mp3|m4a|wav|ogg|oga|flac|aac|opus)$/i.test(String(file.path || ''));
}

function is_video_file(file)
{
    const mime = String(file.mime || '');
    // The server tells by the streams inside: a voice in a .webm is no video.
    return mime.startsWith('video/')
        || (!mime.startsWith('audio/') && /\.(m4v|mkv|mov|mp4|ogv|webm)$/i.test(String(file.path || '')));
}

function has_media_files({files})
{
    return (files || []).some(v => is_audio_file(v) || is_video_file(v));
}

function image_file_summary(file)
{
    const image = file.details || {};
    return [
        image.width && image.height ? `${image.width}×${image.height}` : '',
        image.pages && image.pages > 1 ? `${image.pages} frames` : '',
    ].filter(Boolean).join(' · ');
}

function audio_file_summary(file)
{
    const audio = file.details || {};
    return [
        format_audio_duration(audio.duration_seconds),
        format_audio_bitrate(audio.bit_rate),
        audio.channel_layout || format_audio_channels(audio.channels),
        audio.sample_rate ? `${Math.round(audio.sample_rate/1000)} kHz` : '',
        audio.codec_name ? audio.codec_name.toUpperCase() : '',
    ].filter(Boolean).join(' · ');
}

function video_file_summary(file)
{
    const video = file.details || {};
    return [
        format_audio_duration(video.duration_seconds),
        video.width && video.height ? `${video.width}×${video.height}` : '',
        video.frame_rate ? `${format_frame_rate(video.frame_rate)} fps` : '',
        format_audio_bitrate(video.bit_rate),
        video.codec_name ? video.codec_name.toUpperCase() : '',
        video.audio_codec_name ? `${video.audio_codec_name.toUpperCase()} audio` : '',
    ].filter(Boolean).join(' · ');
}

function format_audio_duration(seconds)
{
    seconds = Math.floor(Number(seconds));
    if (!Number.isFinite(seconds) || seconds < 0) {
        return '';
    }
    const h = Math.floor(seconds/3600);
    const m = Math.floor(seconds % 3600/60);
    const s = seconds % 60;
    if (h) {
        return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
}

function format_audio_bitrate(bit_rate)
{
    bit_rate = Number(bit_rate);
    if (!Number.isFinite(bit_rate) || bit_rate <= 0) {
        return '';
    }
    return `${Math.round(bit_rate/1000)} kbps`;
}

function format_audio_channels(channels)
{
    channels = Number(channels);
    if (!Number.isFinite(channels) || channels <= 0) {
        return '';
    }
    return channels === 1 ? 'mono' : channels === 2 ? 'stereo' : `${channels} ch`;
}

function format_frame_rate(frame_rate)
{
    frame_rate = Number(frame_rate);
    if (!Number.isFinite(frame_rate) || frame_rate <= 0) {
        return '';
    }
    return frame_rate >= 10 ? frame_rate.toFixed(0) : frame_rate.toFixed(2);
}





/**
 * Convert an array of items into a hash map
 *
 * @param items
 * @param fn
 * @returns {{}}
 * @link https://stackoverflow.com/questions/26264956/convert-object-array-to-hash-map-indexed-by-an-attribute-value-of-the-object
 */
function array_index(items, fn)
{
    return Object.fromEntries(items.map(v => [fn(v), v]));
}

const TAG_FILTER_STORAGE_KEY = 'notes.selected_tags';
const TAG_EXCLUDE_STORAGE_KEY = 'notes.excluded_tags';
const NEW_BODY_STORAGE_KEY = 'notes.new_body';
const EDITED_BODIES_STORAGE_KEY = 'notes.edited_bodies';
const TAG_PATTERN = /#[A-Za-z0-9][A-Za-z0-9_-]*/g;
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/g;

function parse_note_tags(body)
{
    const value = String(body || '');
    const lines = value.split(/\r?\n/);
    const first_line = lines[0] || '';
    const matches = first_line.match(TAG_PATTERN) || [];
    if (!matches.length) {
        return {tags: [], display_body: value};
    }

    const non_tag_text = first_line.replace(TAG_PATTERN, '').trim();
    if (/[A-Za-z0-9]/.test(non_tag_text)) {
        return {tags: [], display_body: value};
    }

    const tags = Array.from(new Set(matches.map(v => v.toLowerCase())));
    return {tags, display_body: lines.slice(1).join('\n').trimStart()};
}

// The first line of a note, to name it by.
function note_label(body)
{
    const line = String(body || '').trim().split('\n')[0].replace(/^#+\s+/, '').trim();
    if (!line) {
        return 'a note without text';
    }
    return (line.length > 60) ? `“${line.slice(0, 60)}…”` : `“${line}”`;
}

// Called before the page changes something on its own. What the person works with
// is scrolled back to where it was before the change is seen: the text being typed,
// or else the note in the middle of the window.
function scroll_anchor_hold()
{
    const field = document.querySelector('textarea:focus');
    const cards = Array.from(document.querySelectorAll('.note-card'));
    const elem = (field && is_in_window(field)) ? field : cards.find(v => v.getBoundingClientRect().bottom > window.innerHeight/2);
    const top = elem?.getBoundingClientRect().top;
    requestAnimationFrame(function () {
        if (elem?.isConnected) {
            window.scrollBy(0, elem.getBoundingClientRect().top - top);
        }
    });
}

function is_in_window(elem)
{
    const {top, bottom} = elem.getBoundingClientRect();
    return (bottom > 0) && (top < window.innerHeight);
}

function load_selected_tags()
{
    return load_tag_list(TAG_FILTER_STORAGE_KEY);
}

function load_excluded_tags()
{
    return load_tag_list(TAG_EXCLUDE_STORAGE_KEY);
}

function load_tag_list(key)
{
    try {
        const tags = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(tags) ? tags.filter(v => typeof v === 'string') : [];
    }
    catch {
        return [];
    }
}

// What is typed is kept in its tab till the server has it: through a reload, a
// link to another page, a tab closed and opened again. Other tabs do not see it:
// they may be editing the same note.
function load_typed(key, otherwise)
{
    return JSON.parse(sessionStorage.getItem(key)) ?? otherwise;
}

function save_typed(key, value)
{
    try {
        sessionStorage.setItem(key, JSON.stringify(value));
    }
    catch (error) {
        console.error(error); // longer than the browser takes: it is on the page alone
    }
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

// Shown already, while its text is on the way to the server for the first time.
function is_note_being_made({pending_create, made_at})
{
    return !!pending_create && !made_at;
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

const LINKS_ONLY_STORAGE_KEY = 'notes.links_only';
const LINK_FOCUS_STORAGE_KEY = 'notes.link_focus_uid';
// A note links to another note when its body mentions that note page url:
// https://notes.example.com/r/20260718_120000/ or a bare /r/20260718_120000.
const NOTE_LINK_PATTERN = /(?:https?:\/\/[^\s<>"'`/]+)?\/r\/\d{8}_\d{6}/g;
const NOTE_UID_PATTERN = /\d{8}_\d{6}/;

function extract_note_link_uids(body)
{
    const matches = String(body || '').match(NOTE_LINK_PATTERN) || [];
    return Array.from(new Set(matches.map(v => v.match(NOTE_UID_PATTERN)[0])));
}

/**
 * Connect notes both ways: `links` are the notes this one points at, `backlinks`
 * are the notes pointing back at it. Computed in the browser over the whole list
 * because a backlink of one note changes when another note is edited.
 */
function decorate_note_links(notes)
{
    const notes_by_uid = new Map(notes.map(v => [v.uid, v]));
    const links_by_uid = new Map();
    const backlinks_by_uid = new Map();

    for (const note of notes) {
        const uids = extract_note_link_uids(note.body).filter(v => v !== note.uid && notes_by_uid.has(v));
        links_by_uid.set(note.uid, uids);
        for (const uid of uids) {
            backlinks_by_uid.set(uid, [...(backlinks_by_uid.get(uid) || []), note.uid]);
        }
    }

    return notes.map(function (note) {
        return {
            ...note,
            links: (links_by_uid.get(note.uid) || []).map(v => note_link_item(notes_by_uid.get(v))),
            backlinks: (backlinks_by_uid.get(note.uid) || []).map(v => note_link_item(notes_by_uid.get(v))),
        };
    });
}

function note_link_item(note)
{
    return {uid: note.uid, name: note.name, prefix: note.prefix};
}

function load_links_only()
{
    return localStorage.getItem(LINKS_ONLY_STORAGE_KEY) === '1';
}

function load_link_focus_uid()
{
    return localStorage.getItem(LINK_FOCUS_STORAGE_KEY) || null;
}

function extract_youtube_items(body)
{
    const urls = String(body || '').match(URL_PATTERN) || [];
    const seen = new Set();
    const out = [];

    for (const raw_url of urls) {
        const url = raw_url.replace(/[)\].,!?;:]+$/g, '');
        const id = parse_youtube_id(url);
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        out.push({
            id,
            url,
            label: `YouTube ${out.length + 1}`,
            embed_url: `https://www.youtube.com/embed/${id}?autoplay=1&rel=0`,
        });
    }

    return out;
}

// The links the facebook-reel job downloads: facebook.com/reel/<id>,
// facebook.com/share/r/<code> and fb.watch/<code>
function has_facebook_reel(body)
{
    const urls = String(body || '').match(URL_PATTERN) || [];
    return urls.some(function (url) {
        try {
            const parsed = new URL(url);
            const host = parsed.hostname.replace(/^www\./, '');
            if (host === 'fb.watch') {
                return true;
            }
            const is_facebook = host === 'facebook.com' || host.endsWith('.facebook.com');
            return is_facebook && /^\/(?:reel\/\d+|share\/r\/[^/]+)/.test(parsed.pathname);
        }
        catch {
            return false;
        }
    });
}

function parse_youtube_id(url)
{
    try {
        const parsed = new URL(url);
        const host = parsed.hostname.replace(/^www\./, '');

        if (host === 'youtu.be') {
            return clean_youtube_id(parsed.pathname.split('/').filter(Boolean)[0]);
        }

        const is_youtube = host === 'youtube.com' || host.endsWith('.youtube.com');
        const is_youtube_nocookie = host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
        if (!is_youtube && !is_youtube_nocookie) {
            return null;
        }

        if (parsed.pathname === '/watch') {
            return clean_youtube_id(parsed.searchParams.get('v'));
        }

        const parts = parsed.pathname.split('/').filter(Boolean);
        if (['embed', 'shorts', 'live'].includes(parts[0])) {
            return clean_youtube_id(parts[1]);
        }
    }
    catch {
    }

    return null;
}

function clean_youtube_id(value)
{
    const id = String(value || '').trim();
    return /^[A-Za-z0-9_-]{6,}$/.test(id) ? id : null;
}

// What was chosen, dropped or pasted: files, and folders as entries. It comes before the
// first await, after which a drop and a paste are empty.
function get_event_files(event)
{
    const transfer = event.dataTransfer || event.clipboardData;
    if (!transfer) {
        return Array.from(event.target.files).map(function (file) {
            file.fullPath ??= `/${file.webkitRelativePath || file.name}`;
            return file;
        });
    }
    // An entry gives its file as it is when it is sent. A picture taken from another page has
    // none, and WebKit cannot read that of a picture in the clipboard.
    return Array.from(transfer.items).map(function (item) {
        const entry = item.webkitGetAsEntry();
        return (entry?.isDirectory || (entry && event.dataTransfer)) ? entry : item.getAsFile();
    }).filter(Boolean);
}

// The files among `items` and in the folders among them, inner ones too, and the folders
// that could not be read.
async function read_folders(items)
{
    const all = [...items];
    const unread = [];
    for (const item of all) {
        if (!item.isDirectory) {
            continue;
        }
        try {
            for (const entry of await read_folder(item)) {
                all.push(entry); // an inner folder gets its turn in this same loop
            }
        }
        catch (error) {
            console.warn(`Not read: ${item.fullPath}`, error);
            unread.push(item);
        }
    }
    return {files: all.filter(v => !v.isDirectory), unread};
}

// A reader gives its entries in no order, in parts of 100 at most, then an empty part.
async function read_folder(folder)
{
    const entries = [];
    const reader = folder.createReader();
    while (true) {
        const part = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!part.length) {
            const {compare} = new Intl.Collator(undefined, {numeric: true});
            return entries.sort((a, b) => compare(a.name, b.name));
        }
        entries.push(...part);
    }
}

// `item` is a file already, or the entry of one, which gives the file as it is now.
async function read_file(item)
{
    if (!item.isFile) {
        return item;
    }
    const file = await new Promise((resolve, reject) => item.file(resolve, reject));
    file.fullPath = item.fullPath;
    return file;
}
