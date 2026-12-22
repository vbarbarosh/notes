const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// in-turn.js is a classic script: its functions become properties of the context.
const page = vm.createContext({navigator: {}});
vm.runInContext(fs.readFileSync(`${__dirname}/in-turn.js`, 'utf8'), page);

describe('in_turn', function () {
    afterEach(() => page.navigator = {});

    it('starts one when the one before has ended', async function () {
        const calls = [];
        const gate = Promise.withResolvers();
        const first = page.in_turn('a', async function () {
            calls.push('first starts');
            await gate.promise;
            calls.push('first ends');
            return 1;
        });
        const second = page.in_turn('a', async function () {
            calls.push('second starts');
            return 2;
        });
        await new Promise(setImmediate);
        assert.deepEqual(calls, ['first starts']);
        gate.resolve();
        assert.deepEqual(await Promise.all([first, second]), [1, 2]);
        assert.deepEqual(calls, ['first starts', 'first ends', 'second starts']);
    });
    it('holds up nothing of another key', async function () {
        const gate = Promise.withResolvers();
        const first = page.in_turn('b', () => gate.promise);
        assert.equal(await page.in_turn('c', async () => 3), 3);
        gate.resolve();
        await first;
    });
    it('goes on after one that failed', async function () {
        const first = page.in_turn('d', async () => Promise.reject(new Error('no space')));
        const second = page.in_turn('d', async () => 4);
        await assert.rejects(first, /no space/);
        assert.equal(await second, 4);
    });
    it('waits for the other tabs where the browser has locks', async function () {
        const asked = [];
        page.navigator = {locks: {request: async function (key, fn) {
            asked.push(key);
            return fn({name: key});
        }}};
        assert.equal(await page.in_turn('e', async (...args) => args.length), 0);
        assert.deepEqual(asked, ['e']);
    });
});
