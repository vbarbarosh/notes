const JOBS_EVENTS_RETRY_MS = 5000;
const JOBS_EVENTS_RETRY_MAX_MS = 60000;

// Calls `fn` when the jobs may have changed: when the server says so, and each time the
// page begins to listen, for what it has not heard before. `on_lost` is called when it
// hears nothing. Returns what ends it.
//
// A page listens only while it is seen. Over plain HTTP a browser has six connections to
// an address, for all its tabs together, and who listens keeps one: with six tabs open
// nothing else came through, neither a page nor a save.
function api_jobs_events(fn, on_lost = null)
{
    let source = null;
    let timer = null;
    let retry_ms = JOBS_EVENTS_RETRY_MS;

    document.addEventListener('visibilitychange', restart);
    restart();
    return end;

    function restart() {
        stop();
        retry_ms = JOBS_EVENTS_RETRY_MS;
        if (document.visibilityState === 'visible') {
            connect();
        }
    }

    function connect() {
        source = new EventSource('/api/v1/jobs/events');
        source.addEventListener('jobs_connected', function (event) {
            retry_ms = JOBS_EVENTS_RETRY_MS;
            fn(event);
        });
        source.addEventListener('jobs_changed', fn);
        source.addEventListener('error', function () {
            on_lost?.();
            // The browser takes up a lost connection by itself, but not a refused one: a
            // proxy refuses while the app behind it starts, and when the session has ended.
            if (source.readyState === EventSource.CLOSED) {
                timer = setTimeout(connect, retry_ms);
                retry_ms = Math.min(2*retry_ms, JOBS_EVENTS_RETRY_MAX_MS);
            }
        });
    }

    function stop() {
        clearTimeout(timer);
        source?.close();
    }

    function end() {
        document.removeEventListener('visibilitychange', restart);
        stop();
    }
}
