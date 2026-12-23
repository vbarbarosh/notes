const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const {mock} = require('node:test');

// api-jobs-events.js is a classic script: its functions become properties of the context.
describe('api_jobs_events', function () {
    let end;
    let heard;
    let lost;
    let page;
    let streams;

    beforeEach(function () {
        mock.timers.enable({apis: ['setTimeout']});
        heard = [];
        lost = 0;
        streams = [];
        page = vm.createContext({
            EventSource: class extends EventTarget {
                static CLOSED = 2;
                readyState = 0;
                constructor() {
                    super();
                    streams.push(this);
                }
                close() {
                    this.readyState = 2;
                }
            },
            clearTimeout,
            document: Object.assign(new EventTarget(), {visibilityState: 'visible'}),
            setTimeout,
        });
        vm.runInContext(fs.readFileSync(`${__dirname}/api-jobs-events.js`, 'utf8'), page);
    });
    afterEach(() => mock.timers.reset());

    it('calls when the server says so, and each time the page begins to listen', function () {
        listen();
        for (const v of ['jobs_connected', 'jobs_changed', 'jobs_connected']) {
            say(v);
        }
        assert.deepEqual(heard, ['jobs_connected', 'jobs_changed', 'jobs_connected']);
        see('hidden');
        see('visible');
        say('jobs_connected');
        assert.equal(heard.length, 4);
        assert.equal(lost, 0);
    });
    it('listens only while the page is seen', function () {
        page.document.visibilityState = 'hidden';
        listen();
        assert.equal(count_open(), 0);
        for (const [state, count] of [['visible', 1], ['hidden', 0], ['visible', 1], ['visible', 1]]) {
            see(state);
            assert.equal(count_open(), count);
        }
    });
    it('opens a refused stream again, each time later, up to a minute', function () {
        listen();
        assert.deepEqual([1, 2, 3, 4, 5, 6].map(refuse), [5, 10, 20, 40, 60, 60]);
        say('jobs_connected');
        assert.deepEqual([1, 2].map(refuse), [5, 10]);
        assert.equal(lost, 8);
    });
    it('opens it at once when the page is seen again', function () {
        listen();
        refuse();
        say('error', 2);
        see('hidden');
        mock.timers.tick(600000);
        assert.equal(count_open(), 0);
        see('visible');
        assert.equal(count_open(), 1);
        assert.equal(refuse(), 5);
    });
    it('leaves a lost stream to the browser, which takes it up by itself', function () {
        listen();
        say('error', 0);
        mock.timers.tick(600000);
        assert.deepEqual([streams.length, lost], [1, 1]);
    });
    it('is over once it is ended', function () {
        listen();
        say('error', 2);
        end();
        mock.timers.tick(600000);
        see('hidden');
        see('visible');
        assert.equal(streams.length, 1);
        assert.equal(count_open(), 0);
    });

    function listen() {
        end = page.api_jobs_events(v => heard.push(v.type), () => ++lost);
    }

    function see(state) {
        page.document.visibilityState = state;
        page.document.dispatchEvent(new Event('visibilitychange'));
    }

    function say(type, ready_state = 1) {
        streams.at(-1).readyState = ready_state;
        streams.at(-1).dispatchEvent(new Event(type));
    }

    function count_open() {
        return streams.filter(v => v.readyState !== 2).length;
    }

    // Returns the seconds until the next one is opened.
    function refuse() {
        const {length} = streams;
        say('error', 2);
        let seconds = 0;
        for (; (streams.length === length) && (seconds < 1000); ++seconds) {
            mock.timers.tick(1000);
        }
        return seconds;
    }
});
