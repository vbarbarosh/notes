// `fetch` for what the app serves. The app never redirects: a redirect comes from
// the sign-in proxy in front of it, which sends a request made without a session
// to its own page. That page must never be taken for a file or for an answer.
async function app_fetch(url, options)
{
    const response = await fetch(url, {...options, redirect: 'manual'});
    if (response.type === 'opaqueredirect') {
        throw Object.assign(new Error('You are signed out. Open the notes in another tab, sign in there, then try again'), {is_signed_out: true});
    }
    return response;
}
