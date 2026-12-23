// Why a save did not get through, in a few words for whoever typed the text.
// `error` is what the request threw: it has a `status` when the server answered, and a `reason` when
// it gave one, which tells what to change.
function format_save_error(error, path)
{
    if (error.is_signed_out || (error.status === 401)) {
        return 'you are signed out, sign in in another tab';
    }
    if (error.name === 'TimeoutError') {
        return 'the server does not answer';
    }
    if (!error.status) {
        return 'no connection to the server';
    }
    if (error.status === 404) {
        return 'the note is not there any more';
    }
    if (error.status === 507) {
        return 'no room left on the server';
    }
    if (error.reason) {
        return `${error.reason} (${path})`;
    }
    if (error.status === 413) {
        return `too big for the server (${path})`;
    }
    return (error.status >= 500) ? `the server failed (${error.status})` : `the server refused it (${error.status})`;
}
