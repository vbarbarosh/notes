const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const {mock} = require('node:test');

// terminal-panel.js is a classic script: its functions become properties of the context.
describe('terminal-panel', function () {
    let answer_ms; // how long the server takes to answer
    let asked; // how often it was asked for the active jobs
    let component;
    let error; // what it answers in place of them
    let panel;
    let sockets;
    let uids; // the active jobs
    let written; // on the screen

    beforeEach(function () {
        mock.timers.enable({apis: ['Date', 'setInterval', 'setTimeout']});
        answer_ms = 0;
        asked = 0;
        error = null;
        sockets = [];
        uids = ['other', 'job'];
        written = [];
        panel = mount({uid: 'job', user_uid: 'alice', tty_token: 'secret'});
    });
    afterEach(() => mock.timers.reset());

    it('makes a lost connection again and goes on where it was', async function () {
        assert.equal(label(), 'connecting…');
        sockets[0].open();
        sockets[0].print('one\r\n', 0);
        sockets[0].print('two\r\n', 5);
        assert.equal(label(), 'connected');
        sockets[0].lose(1006);
        assert.equal(label(), 'no connection, trying again…');
        await tick(1000);
        assert.equal(sockets.length, 2);
        assert.deepEqual(sockets.map(v => v.url.searchParams.get('since')), ['0', '10']);
        assert.equal(sockets[1].url.searchParams.get('token'), 'secret');
        sockets[1].open();
        sockets[1].print('three\r\n', 10);
        assert.equal(label(), 'connected');
        assert.deepEqual(written, ['one\r\n', 'two\r\n', 'three\r\n']);
    });
    it('begins anew when the server no longer has all it has missed', async function () {
        sockets[0].open();
        sockets[0].print('one\r\n', 0);
        sockets[0].lose(1006);
        await tick(1000);
        sockets[1].open();
        sockets[1].print('nine\r\n', 40);
        sockets[1].print('ten\r\n', 46);
        assert.deepEqual(written, ['one\r\n', 'RESET', 'nine\r\n', 'ten\r\n']);
        sockets[1].lose(1006);
        await tick(1000);
        assert.equal(sockets[2].url.searchParams.get('since'), '51');
    });
    it('tries less and less often, up to twice a minute, till it is back', async function () {
        error = new Error('The server did not answer');
        sockets[0].lose(1006);
        const waits = [];
        while (waits.length < 7) {
            waits.push(await seconds_until_asked());
        }
        assert.deepEqual(waits, [1, 2, 4, 8, 16, 30, 30]);
        error = null;
        await tick(30000);
        sockets[1].open();
        sockets[1].lose(1006);
        assert.equal(await seconds_until_asked(), 1);
    });
    it('takes a connection for dead when nothing comes any more', async function () {
        sockets[0].open();
        sockets[0].print('one\r\n', 0);
        mock.timers.setTime(Date.now() + 3600000); // the lid is closed for an hour: no timer runs
        assert.equal(label(), 'connected');
        await tick(5000);
        assert.equal(label(), 'no connection, trying again…');
        assert.ok(sockets[0].is_closed);
        await tick(1000);
        assert.equal(sockets.length, 2);
        assert.equal(sockets[1].url.searchParams.get('since'), '5');
        await tick(70000); // it is not answered
        assert.equal(sockets.length, 3);
    });
    it('keeps a quiet connection while the heartbeat comes', async function () {
        sockets[0].open();
        for (let i = 0; i < 10; ++i) {
            await tick(25000);
            sockets[0].beat();
        }
        assert.equal(label(), 'connected');
        assert.equal(sockets.length, 1);
        assert.deepEqual(written, []);
        await tick(60000);
        assert.equal(label(), 'connected');
        await tick(5000);
        assert.equal(label(), 'no connection, trying again…');
    });
    it('ends when the shell has ended, and tries nothing more', async function () {
        sockets[0].open();
        sockets[0].lose(1000);
        assert.equal(label(), 'session ended');
        assert.equal(written.length, 1);
        assert.match(written[0], /terminal session ended/);
        await tick(120000);
        assert.equal(asked, 0);
        assert.equal(sockets.length, 1);
    });
    it('ends when the shell has ended meanwhile', async function () {
        sockets[0].open();
        sockets[0].lose(1006);
        uids = ['other'];
        await tick(1000);
        assert.equal(label(), 'session ended');
        assert.match(written.join(''), /terminal session ended/);
        await tick(120000);
        assert.equal(asked, 1);
        assert.equal(sockets.length, 1);
    });
    it('says that one is signed out, and goes on after the sign-in', async function () {
        sockets[0].open();
        sockets[0].lose(1006);
        error = Object.assign(new Error('You are signed out'), {is_signed_out: true});
        await tick(1000);
        assert.equal(label(), 'you are signed out');
        error = null;
        await tick(2000);
        assert.equal(sockets.length, 2);
    });
    it('tries nothing more once it is closed', async function () {
        sockets[0].lose(1006);
        component.beforeUnmount.call(panel);
        await tick(120000);
        assert.equal(asked, 0);
    });
    it('does nothing with an answer that comes once it is closed', async function () {
        component.beforeUnmount.call(panel);
        answer_ms = 500;
        for (const [answer_error, answer_uids] of [[null, ['job']], [null, []], [new Error('The server did not answer'), []]]) {
            panel = mount({uid: 'job'});
            error = answer_error;
            uids = answer_uids;
            const {length} = sockets;
            sockets.at(-1).lose(1006);
            asked = 0;
            await tick(1000);
            component.beforeUnmount.call(panel);
            await tick(120000);
            assert.equal(asked, 1);
            assert.equal(sockets.length, length);
            assert.deepEqual(written, []);
        }
    });

    function mount(job) {
        const page = vm.createContext({
            FitAddon: {FitAddon: FakeFitAddon},
            ResizeObserver: FakeResizeObserver,
            Terminal: FakeTerminal,
            URLSearchParams,
            WebSocket: FakeWebSocket,
            Date,
            api_jobs_list,
            app: {component: (name, options) => component = options},
            clearInterval,
            clearTimeout,
            css: function () {},
            location: {protocol: 'http:', host: 'notes'},
            setInterval,
            setTimeout,
            window: {innerWidth: 1000, innerHeight: 800},
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/terminal-panel.js`, 'utf8'), page);
        const window = {getBoundingClientRect: () => ({left: 0, top: 0, width: 900, height: 600})};
        const out = {...component.data(), job, $refs: {window, screen: {}}, $nextTick: v => v()};
        for (const [name, fn] of Object.entries(component.methods)) {
            out[name] = fn.bind(out);
        }
        component.mounted.call(out);
        return out;
    }

    async function api_jobs_list() {
        const answer_error = error;
        const out = {items: uids.map(v => ({uid: v}))};
        asked++;
        if (answer_ms) {
            await new Promise(v => setTimeout(v, answer_ms));
        }
        if (answer_error) {
            throw answer_error;
        }
        return out;
    }

    function label() {
        return component.computed.state_label.call(panel);
    }

    async function tick(ms) {
        for (let left = ms; left > 0; left -= 500) {
            mock.timers.tick(500);
            await new Promise(v => setImmediate(v)); // what waits for a promise that is done
        }
    }

    async function seconds_until_asked() {
        const before = asked;
        let out = 0;
        while (asked === before) {
            await tick(1000);
            out++;
        }
        return out;
    }

    class FakeWebSocket {
        static OPEN = 1;
        constructor(url) {
            this.url = new URL(url);
            sockets.push(this);
        }
        send() {
        }
        close() {
            this.is_closed = true;
        }
        open() {
            this.readyState = 1;
            this.onopen();
        }
        print(data, begin) {
            this.onmessage({data: JSON.stringify({type: 'output', data, begin})});
        }
        beat() {
            this.onmessage({data: JSON.stringify({type: 'heartbeat'})});
        }
        lose(code) {
            this.readyState = 3;
            this.onclose({code});
        }
    }

    class FakeTerminal {
        buffer = {onBufferChange: function () {}};
        loadAddon() {
        }
        open() {
        }
        attachCustomKeyEventHandler() {
        }
        onData() {
        }
        focus() {
        }
        dispose() {
        }
        write(data) {
            written.push(data);
        }
        reset() {
            written.push('RESET');
        }
    }

    class FakeFitAddon {
        fit() {
        }
    }

    class FakeResizeObserver {
        observe() {
        }
        disconnect() {
        }
    }
});
