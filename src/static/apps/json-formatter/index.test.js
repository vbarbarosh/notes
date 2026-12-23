const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// The page's own script runs here whole, over as much of a browser as it asks for.
const html = fs.readFileSync(`${__dirname}/index.html`, 'utf8');
const script = html.slice(html.lastIndexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));

describe('json-formatter', function () {
    it('passes its own checks', function () {
        assert.match(make_page().at('selfcheck').innerHTML, /(\d+)\/\1 passed/);
    });

    it('leaves the caret alone in a pause of the typing, and tells the error', function () {
        const page = make_page();
        page.type('{"a": 1 2}');

        assert.equal(page.at('input').selection, undefined);
        assert.match(page.at('errBox').textContent, /\(line 1, col 9\)$/);
    });

    it('selects the place of the error when it is asked to format', function () {
        const page = make_page();
        page.type('{"a": 1\n "b": 2}');
        page.at('btnFormat').emit('click');

        assert.deepEqual(page.at('input').selection, [9, 10]);
        assert.match(page.at('errBox').textContent, /JSON \(line 2, col 2\)$/);
    });

    it('finds the place in the words of Firefox', function () {
        for (const [place, selection] of [['line 1 column 3', [2, 3]], ['line 3 column 2', [5, 6]]]) {
            const page = make_page({JSON: {parse: () => throw_syntax_error(`JSON.parse: unexpected character at ${place} of the JSON data`)}});
            page.type('ab\n\ncde');
            page.at('btnFormat').emit('click');

            assert.deepEqual(page.at('input').selection, selection);
            assert.match(page.at('errBox').textContent, /^JSON\.parse: unexpected character \(line \d, col \d\)$/);
        }
    });

    it('tells no place in tolerant mode, where it is one of the cleaned text', function () {
        const page = make_page();
        page.at('optTolerant').checked = true;
        page.type('{a: 1,\n b: 2 3}');
        page.at('btnFormat').emit('click');

        assert.equal(page.at('input').selection, undefined);
        assert.doesNotMatch(page.at('errBox').textContent, /position|line|column/);
    });

    const numbers = ['12345678901234567890', '-9007199254740993', '0.1000000000000000055', '1e400', '1e-400', '-0', '-0.0'];
    for (const options of [[], ['optSort'], ['optMin'], ['optTolerant'], ['optUnquoteKeys'], ['optOnePerLine']]) {
        it(`keeps each number as it was written${options.map(v => ` with ${v}`)}`, function () {
            for (const number of numbers) {
                const page = make_page();
                for (const option of options) {
                    page.at(option).checked = true;
                }
                page.type(`[{"n":${number}},{"n":[${number}]}]`);

                // Without its layout: the spaces, the quotes of the keys, a comma after the last one.
                const output = page.at('output').textContent.replace(/[\s"]|,(?=\s*\])/g, '');
                assert.equal(output, `[{n:${number}},{n:[${number}]}]`);
            }
        });
    }

    it('lays out a list with a long number in it as one with a short number', function () {
        const [short, long] = ['1', '12345678901234567890'].map(function (number) {
            const page = make_page();
            page.at('optOnePerLine').checked = true;
            page.type(`[${number}, {"a": 1}]`);
            return page.at('output').textContent;
        });

        assert.equal(long, short.replace('1', '12345678901234567890'));
    });

    it('writes a number in its short form when that is the same number', function () {
        const page = make_page();
        page.at('optMin').checked = true;
        page.type('[1.0, 1E2, 0.50, -7, 1.5e3, 1234567890123456.0]');

        assert.equal(page.at('output').textContent, '[1,100,0.5,-7,1500,1234567890123456]');
    });

    it('reads a dropped file, and leaves a dropped text to the browser', function () {
        const page = make_page();
        const prevented = ['Files', 'text/plain'].map(function (type) {
            const dataTransfer = {types: [type], files: type === 'Files' ? [{}] : []};
            return ['dragover', 'drop'].map(v => page.at('input').emit(v, {dataTransfer}));
        });

        assert.deepEqual(prevented, [[true, true], [false, false]]);
    });

    it('sorts keys of any name', function () {
        const page = make_page();
        page.at('optMin').checked = true;
        page.at('optSort').checked = true;
        page.type('{"b": 1, "__proto__": {"d": 1, "c": 2}, "": 3}');

        assert.equal(page.at('output').textContent, '{"":3,"__proto__":{"c":2,"d":1},"b":1}');
    });
});

function make_page(globals = {})
{
    const elements = {optAuto: make_element({checked: true}), indentSel: make_element({value: '4'})};
    let timer = null;
    vm.runInNewContext(script, {
        Blob,
        FileReader: function () {
            this.readAsText = function () {};
        },
        console: {log: () => {}},
        document: {addEventListener: () => {}, getElementById: at},
        localStorage: {getItem: () => null, setItem: () => {}},
        clearTimeout: function () {
            timer = null;
        },
        setTimeout: function (fn) {
            timer = fn;
        },
        ...globals,
    });
    return {
        at,
        // What is typed before a pause long enough for the page to format it.
        type: function (text) {
            at('input').value = text;
            at('input').emit('input');
            timer();
        },
    };

    function at(id) {
        elements[id] ??= make_element();
        return elements[id];
    }
}

function make_element(values = {})
{
    const handlers = {};
    return {
        checked: false,
        textContent: '',
        value: '',
        ...values,
        addEventListener: function (name, fn) {
            handlers[name] = fn;
        },
        // Tells whether the browser is kept from what it does by itself.
        emit: function (name, values = {}) {
            let is_prevented = false;
            handlers[name]({
                ...values,
                preventDefault: function () {
                    is_prevented = true;
                },
            });
            return is_prevented;
        },
        focus: function () {},
        setSelectionRange: function (...range) {
            this.selection = range;
        },
    };
}

function throw_syntax_error(message)
{
    throw new SyntaxError(message);
}
