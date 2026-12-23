const fs = require('fs');
const html_asset_versions = require('./html_asset_versions');
const path = require('path');

const USER_UID_META = '<meta name="user-uid" content="">';

/**
 * Sends a static HTML page with its local script and stylesheet references
 * versioned. The page itself is never cached: it is the one URL that must
 * always be fresh for the versioned references to reach the browser.
 *
 * A page with an empty `<meta name="user-uid">` gets the uid of its user
 * there: what it keeps in the browser is of that user alone.
 *
 * @param {import('express').Response} res
 * @param {string} static_root - directory the pages are served from
 * @param {string} file - absolute path of the page under static_root
 * @param {string|null} [user_uid] - as the proxy names the user, not checked yet
 */
async function html_page_send(res, static_root, file, user_uid)
{
    const html = await fs.promises.readFile(file, 'utf8');
    const page = await html_asset_versions(html, static_root, path.dirname(file));
    const safe_user_uid = /^[0-9a-zA-Z_-]+$/.test(user_uid ?? '') ? user_uid : '';
    res.set('Cache-Control', 'no-cache');
    res.type('html');
    res.send(page.replace(USER_UID_META, `<meta name="user-uid" content="${safe_user_uid}">`));
}

module.exports = html_page_send;
