const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// The page's own script runs here whole. In place of Vue there are values which tell their watchers at once, in place of
// the two editors what a person does in them.
const html = fs.readFileSync(`${__dirname}/index.html`, 'utf8');
const script = html.slice(html.lastIndexOf('<script type="module">') + '<script type="module">'.length, html.lastIndexOf('</script>'));

describe('json-editor', function () {
    it('leaves the text alone that is being typed, and keeps it', function () {
        const page = make_page();
        page.editor.type('[{"id": 1, "title": "A"}]');
        page.editor.type('[{"id": 1, "title": "AB"}]');

        assert.equal(page.editor.given.length, 1);
        assert.equal(page.app.rows[0].title, 'AB');
        assert.equal(make_page(page.storage).editor.text, '[{"id": 1, "title": "AB"}]');
    });

    it('keeps a half typed text, and shows the rows of the last whole one', function () {
        const page = make_page();
        page.editor.type('[1, 2]');
        page.editor.type('[1, 2, ');

        assert.deepEqual(page.app.rows, [1, 2]);
        assert.equal(make_page(page.storage).editor.text, '[1, 2, ');
    });

    it('keeps every digit of a long number', function () {
        const page = make_page();
        page.editor.type('[12345678901234567890]');

        assert.equal(page.editor.text, '[12345678901234567890]');
        assert.equal(make_page(page.storage).editor.text, '[12345678901234567890]');
    });

    const documents = [
        {name: 'null', text: 'null', count: 0},
        {name: 'a number', text: '5', count: 0},
        {name: 'a string', text: '"five"', count: 0},
        {name: 'an object', text: '{"a": 1, "b": {"c": 2}}', count: 2},
        {name: 'an empty list', text: '[]', count: 0},
        {name: 'a list of anything', text: '[1, null, [2], {"id": 3}]', count: 4},
        {name: 'a text that is no JSON', text: '{"a": ', count: 0},
    ];
    for (const {name, text, count} of documents) {
        it(`opens ${name}`, function () {
            const page = make_page({render_as_table_items: text});

            assert.equal(page.editor.text, text);
            assert.equal(page.app.rows.length, count);
            page.app.click_all();
            assert.equal(page.app.selection.length, count);
        });
    }

    it('gives back as it was typed what the tree did not change', function () {
        const page = make_page();
        page.editor.type('[12345678901234567890,\n\n1]');
        page.editor.choose_mode('tree');
        page.editor.choose_mode('code');

        assert.equal(page.editor.text, '[12345678901234567890,\n\n1]');
    });

    it('keeps what was changed in the tree, line by line', function () {
        const page = make_page();
        page.editor.choose_mode('tree');
        page.editor.change_tree([1, 2]);
        page.editor.choose_mode('code');

        assert.equal(page.editor.text, '[\n    1,\n    2\n]');
        assert.equal(make_page(page.storage).editor.text, '[\n    1,\n    2\n]');
    });

    it('says so when a text is not kept', function () {
        const page = make_page();
        page.editor.type('[1]');
        assert.equal(page.app.is_kept, true);
        page.editor.type(`["${'x'.repeat(4e6)}"]`);
        assert.equal(page.app.is_kept, false);
        assert.equal(page.storage.render_as_table_items, '[1]');
        page.editor.type('[2]');
        assert.equal(page.app.is_kept, true);

        const full = make_page(new Proxy({}, {set: throw_quota_exceeded}));
        full.editor.type('[1]');
        assert.equal(full.app.is_kept, false);
        assert.deepEqual(full.app.rows, [1]);
    });

    it('keeps the columns as they are typed, and shows them when their editor is left', function () {
        const page = make_page();
        const text = "[{title: 'both', str: v => v.id + v.title}]";
        page.columns_editor.type(text);
        assert.deepEqual(page.app.columns.map(v => v.title), ['id', 'title']);
        assert.equal(make_page(page.storage).columns_editor.state.doc, text);

        page.columns_editor.leave();
        assert.deepEqual(page.app.columns.map(v => v.title), ['both']);
        assert.equal(page.columns_editor.given.length, 0);
    });

    it('leaves the rows selected that did not change', function () {
        const page = make_page({render_as_table_items: '[{"id": 1}, {"id": 2}, {"id": 3}]'});
        page.app.click_all();
        page.editor.type('[{"id": 1}, {"id": 22}, {"id": 3}]');

        assert.deepEqual(page.app.selection.map(v => v.id), [1, 3]);
    });

    it('has the syntax checker loaded from a blob, for the policy of the page refuses a data address', function () {
        const page = make_page();

        assert.deepEqual(page.syntax_checker, {name: 'ace/mode/json_worker', type: 'text/javascript', text: 'check() // ✓'});
    });
});

function make_page(storage = {})
{
    const out = {storage};
    const options = {};
    vm.runInNewContext(script, {
        atob,
        console: {log: () => {}},
        localStorage: storage,
        window: {CM6: make_codemirror()},
        Blob: class {
            constructor(parts, {type}) {
                Object.assign(this, {type, text: Buffer.concat(parts).toString()});
            }
        },
        JSONEditor: make_jsoneditor_class(out),
        URL: {createObjectURL: v => v},
        Uint8Array,
        Vue: {
            createApp: function (v) {
                Object.assign(options, v);
                return {mount: () => {}};
            },
        },
    });
    out.app = make_instance(options);
    out.editor = mount_editor(options.components.jsoneditor, out.app, 'items_str')._jsoneditor;
    out.columns_editor = mount_editor(options.components.codemirror, out.app, 'columns_str', out.app.input_columns)._codemirror;
    return out;
}

// An editor in the page, bound by v-model to a value of the app.
function mount_editor(options, app, name, input)
{
    const out = make_instance(options, {modelValue: app[name], $el: {}});
    out.$emit = function (event, value) {
        if (event === 'input') {
            input(value);
            return;
        }
        app[name] = value;
        out.modelValue = value;
    };
    options.mounted.call(out);
    return out;
}

function make_instance({data, computed = {}, methods = {}, watch = {}}, props = {})
{
    return new Proxy({...props, ...data?.()}, {
        get: function (values, name, instance) {
            return computed[name] ? computed[name].call(instance) : (methods[name]?.bind(instance) ?? values[name]);
        },
        set: function (values, name, value, instance) {
            const is_new = (values[name] !== value);
            values[name] = value;
            if (is_new) {
                watch[name]?.call(instance, value);
            }
            return true;
        },
    });
}

function make_jsoneditor_class(page)
{
    const worker_url = `data:application/javascript;base64,${Buffer.from('check() // ✓').toString('base64')}`;
    return class {
        static ace = {config: {
            moduleUrl: () => worker_url,
            set: () => {},
            setModuleUrl: function (name, blob) {
                page.syntax_checker = {name, ...blob};
            },
        }};

        mode = 'code';
        given = [];
        constructor(elem, options) {
            this.options = options;
            options.onModeChange?.('code');
        }
        get() {
            return (this.mode === 'tree') ? this.value : JSON.parse(this.text);
        }
        getMode() {
            return this.mode;
        }
        getText() {
            return (this.mode === 'tree') ? JSON.stringify(this.value) : this.text;
        }
        setText(text) {
            this.given.push(text);
            this.text = text;
        }
        type(text) {
            this.text = text;
            this.options.onChange();
        }
        change_tree(value) {
            this.value = value;
            this.options.onChange();
        }
        choose_mode(mode) {
            const prev_mode = this.mode;
            const [value, text] = [this.get(), this.getText()];
            Object.assign(this, {mode, value, text});
            this.options.onModeChange?.(mode, prev_mode);
        }
    };
}

function make_codemirror()
{
    const extension = {of: () => {}};
    return {
        defaultKeymap: [],
        drawSelection: () => {},
        history: () => {},
        historyKeymap: [],
        indentUnit: extension,
        javascript: () => {},
        keymap: extension,
        lineNumbers: () => {},
        syntaxHighlighting: () => {},
        EditorState: {tabSize: extension},
        EditorView: class {
            static updateListener = {of: v => ({update: v})};

            given = [];
            static domEventHandlers(handlers) {
                return handlers;
            }
            constructor({doc, extensions}) {
                this.state = {doc};
                this.handlers = Object.assign({}, ...extensions);
            }
            dispatch({changes}) {
                this.given.push(changes.insert);
            }
            type(text) {
                this.state = {doc: text};
                this.handlers.update({docChanged: true, state: this.state});
            }
            leave() {
                this.handlers.blur();
            }
        },
    };
}

function throw_quota_exceeded()
{
    throw new Error('QuotaExceededError');
}
