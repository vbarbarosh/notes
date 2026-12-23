const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const PREFIX = '/r/20261201_100000/';

// The selectors of the component, as a page reads them.
const SELECTORS = {
    '[href]': v => 'href' in v.attrs,
    '[poster]': v => 'poster' in v.attrs,
    '[src]': v => 'src' in v.attrs,
    'a[href]:not([href^="#"])': v => v.tag === 'a' && 'href' in v.attrs && !v.attrs.href.startsWith('#'),
    'img': v => v.tag === 'img',
    'ol': v => v.tag === 'ol',
};

// markdown.js is a classic script. There is no page here: the elements are made
// up, and hold no more than what the component asks them.
describe('markdown', function () {
    let component;
    let options;
    let page;

    beforeEach(function () {
        page = vm.createContext({
            Vue: {markRaw: v => v},
            app: {component: (name, options) => component = options},
            css: function () {},
            html: function () {},
            markdownit: v => (options = v) && {linkify: {set: function () {}}, render: vv => `<p>${vv}</p>`},
            window: {},
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/markdown.js`, 'utf8'), page);
    });

    it('leads to the files of the note, on whichever page it is shown', function () {
        for (const url of ['files/a.png', './files/a.png', '../20261202_100000/', 'files/doc.txt?v=1#end', '?v=1', 'http.png', 'files/12:30.png']) {
            assert.equal(fix('a', {href: url}).href, PREFIX + url);
            assert.equal(fix('img', {src: url}).src, PREFIX + url);
            assert.equal(fix('source', {src: url}).src, PREFIX + url);
            assert.equal(fix('video', {poster: url}).poster, PREFIX + url);
        }
        assert.deepEqual(fix('video', {src: 'files/a.mp4', poster: 'files/a.png'}), {src: `${PREFIX}files/a.mp4`, poster: `${PREFIX}files/a.png`});
        assert.equal(fix('img', {src: ' files/a.png\n'}).src, `${PREFIX}files/a.png`);
    });
    it('leaves every other address as it is written', function () {
        for (const url of [
            '',
            '#part',
            '/r/20261202_100000/files/a.png',
            '//example.com/a.png',
            'https://example.com/a.png',
            'HTTPS://example.com/a.png',
            ' https://example.com/a.png',
            'data:image/png;base64,iVBORw0KGgo=',
            'mailto:someone@example.com',
            'web+notes:a',
        ]) {
            assert.equal(fix('a', {href: url}).href, url);
            assert.equal(fix('img', {src: url}).src, url);
        }
    });
    it('opens a link beside the page, but not one to a part of the text', function () {
        const rel = 'noopener noreferrer';
        assert.deepEqual(fix('a', {href: 'https://example.com/'}), {href: 'https://example.com/', target: '_blank', rel});
        assert.deepEqual(fix('a', {href: 'https://example.com/', target: '_self'}), {href: 'https://example.com/', target: '_self', rel});
        assert.deepEqual(fix('a', {href: '#part'}), {href: '#part'});
        assert.deepEqual(fix('a', {name: 'part'}), {name: 'part'});
    });
    it('fetches a picture when one comes near it', function () {
        assert.deepEqual(fix('img', {src: '/a.png'}), {src: '/a.png', loading: 'lazy', decoding: 'async'});
    });
    it('sets the addresses after the text is cleaned', function () {
        const image = make_element('img', {src: 'files/a.png'});
        const root = make_root([image]);
        let options;
        page.window.DOMPurify = {sanitize: function (html, value) {
            assert.equal(html, '<p>the text</p>');
            options = value;
            return root;
        }};
        assert.equal(safe_html({value: 'the text', prefix: PREFIX}), root.innerHTML);
        assert.equal(image.attrs.src, `${PREFIX}files/a.png`);
        assert.equal(options.RETURN_DOM, true);
    });
    it('gives colours to code that is not long, and guesses its language in a text that is not long', function () {
        page.window.hljs = {
            getLanguage: v => v === 'js',
            highlight: () => ({value: 'by its name'}),
            highlightAuto: () => ({value: 'guessed'}),
        };
        const props = {value: ''};
        component.data.call(props);
        for (const [length, expected] of [[100*1024, '<pre><code class="hljs">guessed</code></pre>'], [100*1024 + 1, '<pre><code>1 &lt; 2</code></pre>']]) {
            props.value = 'x'.repeat(length);
            assert.equal(options.highlight('1 < 2', 'js'), '<pre><code class="hljs language-js">by its name</code></pre>');
            assert.equal(options.highlight('1 < 2', ''), expected);
            assert.equal(options.highlight('1 < 2', 'klingon'), expected);
        }
        const code = '<'.repeat(100*1024);
        assert.equal(options.highlight(code, 'js'), '<pre><code class="hljs language-js">by its name</code></pre>');
        assert.equal(options.highlight(`${code}<`, 'js'), `<pre><code>${'&lt;'.repeat(100*1024 + 1)}</code></pre>`);
    });
    it('shows the bare text while there is nothing to clean it with', function () {
        assert.equal(safe_html({value: '<img src="files/a.png">', prefix: PREFIX}), '&lt;img src=&quot;files/a.png&quot;&gt;');
    });

    // The attributes of an element after the addresses are set.
    function fix(tag, attrs) {
        const element = make_element(tag, {...attrs});
        page.markdown_fix_addresses(make_root([element]), PREFIX);
        return element.attrs;
    }
    function safe_html(props) {
        return component.computed.safe_html.call({...component.data(), ...props});
    }
});

function make_element(tag, attrs)
{
    return {
        tag,
        attrs,
        getAttribute: v => attrs[v] ?? null,
        hasAttribute: v => v in attrs,
        setAttribute: (name, value) => attrs[name] = value,
    };
}

function make_root(elements)
{
    return {
        innerHTML: 'the HTML of the root',
        querySelectorAll: v => elements.filter(SELECTORS[v]),
    };
}
