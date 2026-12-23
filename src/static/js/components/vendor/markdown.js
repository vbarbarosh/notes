// The colours of code take five seconds for each megabyte, and half a minute when its language is
// guessed, for that means trying every one. A longer piece of code has none, and in a longer text
// nothing is guessed.
const MARKDOWN_COLOURS_MAX_LENGTH = 100*1024;

// https://github.com/Markdown-it/Markdown-it
app.component('markdown', {
    emits: [],
    props: ['value', 'prefix'],
    // Rendered markdown is inserted as sanitized, inert HTML via v-html. It must
    // NOT be compiled as a Vue template (the previous approach): compiling user
    // content executes Vue interpolation and directives, and markdown-it's
    // html:true passes raw tags/handlers through — both are arbitrary script.
    template: `
        <div class="markdown" v-html="safe_html"></div>
    `,
    data: function () {
        const md = Vue.markRaw(markdownit({
            html: true,
            linkify: true,
            highlight: (str, lang) => highlight_markdown_code(str, lang, this.value.length <= MARKDOWN_COLOURS_MAX_LENGTH),
        }));
        // markdown-it 15 no longer links bare domains (example.com); keep them links
        md.linkify.set({fuzzyLink: true});

        return {
            md,
        };
    },
    computed: {
        safe_html: function () {
            const raw = this.md.render(this.value || '');
            const purifier = window.DOMPurify;
            // Fail closed: if the sanitizer has not loaded, never inject raw
            // markup — degrade to escaped plain text instead.
            if (!purifier || typeof purifier.sanitize !== 'function') {
                return escape_html(this.value || '');
            }
            const root = purifier.sanitize(raw, {
                ADD_ATTR: ['target'],
                FORBID_TAGS: ['style', 'form'],
                FORBID_ATTR: ['srcset'],
                RETURN_DOM: true,
            });
            markdown_fit_numbers(root);
            markdown_fix_addresses(root, this.prefix || '');
            return root.innerHTML;
        },
    },
});

// The numbers of a list stand to the left of its text, and what reaches past the
// edge of the note is cut. The padding of the styles below holds two digits; a
// list with longer numbers, such as one that begins with a year, gets more.
function markdown_fit_numbers(root)
{
    for (const list of root.querySelectorAll('ol')) {
        const last = list.start + list.children.length - 1;
        const digits = Math.max(String(list.start).length, String(last).length);
        if (digits > 2) {
            list.style.paddingLeft = `calc(24px + ${digits - 2}ch)`;
        }
    }
}

// Markdown and raw HTML alike. An address without a scheme or a slash in front
// begins at the folder of the note, whichever page the text is shown on. A link
// opens beside the page, unless it leads to a part of the text or says itself
// where to open.
function markdown_fix_addresses(root, prefix)
{
    for (const attr of ['href', 'poster', 'src']) {
        for (const elem of root.querySelectorAll(`[${attr}]`)) {
            const url = elem.getAttribute(attr).trim();
            if (url && !/^(?:[a-z][a-z0-9+.-]*:|[/#])/i.test(url)) {
                elem.setAttribute(attr, `${prefix}${url}`);
            }
        }
    }
    for (const link of root.querySelectorAll('a[href]:not([href^="#"])')) {
        if (!link.hasAttribute('target')) {
            link.setAttribute('target', '_blank');
        }
        link.setAttribute('rel', 'noopener noreferrer');
    }
    for (const image of root.querySelectorAll('img')) {
        image.setAttribute('loading', 'lazy');
        image.setAttribute('decoding', 'async');
    }
}

function highlight_markdown_code(str, lang, can_guess)
{
    const highlighter = (str.length <= MARKDOWN_COLOURS_MAX_LENGTH) ? window.hljs : null;
    if (highlighter && lang && highlighter.getLanguage(lang)) {
        try {
            const out = highlighter.highlight(str, {language: lang, ignoreIllegals: true}).value;
            return `<pre><code class="hljs language-${escape_attr(lang)}">${out}</code></pre>`;
        }
        catch (error) {
        }
    }

    if (highlighter && can_guess) {
        try {
            const out = highlighter.highlightAuto(str).value;
            return `<pre><code class="hljs">${out}</code></pre>`;
        }
        catch (error) {
        }
    }

    return `<pre><code>${escape_html(str)}</code></pre>`;
}

function escape_attr(value)
{
    return String(value).replace(/[^a-z0-9_-]/gi, '');
}

function escape_html(value)
{
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

html`
    <script src="https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/markdown-it@15.2.0/dist/browser/markdown-it.umd.min.js"></script>
    <link href="https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.13.0/styles/github-dark.min.css" rel="stylesheet">
    <script src="https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.13.0/highlight.min.js"></script>
`;

css`
    .markdown {
        margin: 14px 0 18px;
        font-size: 15px;
        line-height: 1.62;
        color: var(--color-text);
        overflow-wrap: anywhere;
    }

    .markdown > :first-child {
        margin-top: 0;
    }

    .markdown > :last-child {
        margin-bottom: 0;
    }

    .markdown p,
    .markdown ul,
    .markdown ol,
    .markdown blockquote,
    .markdown pre,
    .markdown table {
        margin: 0 0 12px;
    }

    .markdown h1,
    .markdown h2,
    .markdown h3,
    .markdown h4,
    .markdown h5,
    .markdown h6 {
        color: var(--color-text);
        font-weight: 700;
        line-height: 1.25;
        margin: 20px 0 8px;
    }

    .markdown h1 {
        font-size: 1.55em;
        padding-bottom: 7px;
        border-bottom: 1px solid var(--color-line-soft);
    }

    .markdown h2 {
        font-size: 1.32em;
        padding-bottom: 5px;
        border-bottom: 1px solid var(--color-line-soft);
    }

    .markdown h3 {
        font-size: 1.15em;
    }

    .markdown h4,
    .markdown h5,
    .markdown h6 {
        font-size: 1em;
    }

    .markdown a {
        color: var(--color-link-ink);
        text-decoration-color: var(--color-link-underline);
        text-underline-offset: 2px;
    }

    .markdown a:hover {
        color: var(--color-link-hover);
        text-decoration-color: var(--color-link-hover);
    }

    .markdown ul,
    .markdown ol {
        padding-left: 24px;
    }

    .markdown li {
        margin: 4px 0;
    }

    .markdown li > ul,
    .markdown li > ol {
        margin-top: 4px;
        margin-bottom: 4px;
    }

    .markdown blockquote {
        padding: 8px 12px;
        color: var(--color-text-2);
        background: var(--color-surface-tint);
        border-left: 4px solid var(--color-focus);
        border-radius: 0 6px 6px 0;
    }

    .markdown code {
        margin: 0;
        background: var(--color-code-bg);
        color: var(--color-text);
        border: 1px solid var(--color-line-soft);
        border-radius: 4px;
        padding: 1px 5px;
        font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
        font-size: 0.92em;
    }

    .markdown pre {
        background: #202638;
        color: #edf2ff;
        border-radius: 7px;
        padding: 8px 10px;
        overflow-x: auto;
        box-shadow: inset 0 0 0 1px #111827;
    }

    .markdown pre code {
        display: block;
        margin: 0;
        background: transparent;
        color: inherit;
        border: 0;
        padding: 0;
        font-size: 0.9em;
        line-height: 1.55;
    }

    .markdown pre code.hljs {
        padding: 0;
    }

    .markdown kbd {
        margin: 0;
    }

    .markdown table {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.95em;
        background: var(--color-surface);
        border: 1px solid var(--color-line-soft);
        border-radius: 6px;
        overflow: hidden;
        display: block;
    }

    /* On the cells: reset.css gives them a light grey of its own. */
    .markdown th {
        background: var(--color-surface-tint);
    }

    .markdown th,
    .markdown td {
        padding: 6px 9px;
        border: 1px solid var(--color-line-soft);
        text-align: left;
        vertical-align: top;
    }

    .markdown hr {
        border: 0;
        border-top: 1px solid var(--color-line-soft);
        margin: 18px 0;
    }

    .markdown audio,
    .markdown img,
    .markdown video {
        max-width: min(100%, 520px);
    }

    .markdown img,
    .markdown video {
        max-height: 520px;
        border-radius: 7px;
        border: 1px solid var(--color-line);
        box-shadow: 0 1px 7px var(--color-shadow-submit);
        object-fit: contain;
    }
`;
