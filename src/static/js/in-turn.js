const turns_by_key = new Map();

// Runs `fn` when all that was given before under the same key has ended, in the
// other tabs too, and gives its result. For a file that is read, changed and
// written: what another one writes in between would be lost. Browsers give locks
// to secure pages alone; on the others only the turns of this tab are kept.
function in_turn(key, fn)
{
    const out = Promise.resolve(turns_by_key.get(key)).then(run, run);
    turns_by_key.set(key, out);
    return out;

    function run() {
        return navigator.locks ? navigator.locks.request(key, () => fn()) : fn();
    }
}
