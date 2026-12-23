const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const express_send_text = require('./express_send_text');

// What a route has said of the file it was about to send. None of it is true of a refusal.
const FILE_HEADERS = ['Cache-Control', 'Content-Disposition', 'ETag', 'Last-Modified'];

// The last middleware: every error of a route ends here. Whoever sent the request is told the
// reason, and the log has the rest.
function express_error_handler(error, req, res, next)
{
    const {status, message} = refusal_from_error(error, req.method);
    if (status !== 404) {
        req.log(`[error_handler] status=${status} url=${JSON.stringify(req.originalUrl)} stack=${JSON.stringify(error.stack)}`);
    }

    // The answer has begun. Broken off, a part of a file is not taken for the whole.
    if (res.headersSent) {
        res.destroy();
        return;
    }

    for (const name of FILE_HEADERS) {
        res.removeHeader(name);
    }
    if (status === 404) {
        express_send_text(res, 404, message);
        return;
    }
    res.status(status).set(error.headers ?? {}).type('json').send({error: message});
}

function refusal_from_error(error, method)
{
    if (is_not_found(error, method)) {
        return {status: 404, message: 'Not Found'};
    }

    switch (error.code) {
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
        return {status: 500, message: 'The server has no permission for this in its data folder'};
    case 'EDQUOT':
    case 'ENOSPC':
        return {status: 507, message: 'No room left on the disk of the server'};
    case 'EEXIST':
    case 'ENOTDIR':
        return {status: 409, message: 'One of the folders in the path is a file'};
    case 'EISDIR':
        return {status: 409, message: 'A directory exists at the requested path'};
    case 'ENAMETOOLONG':
        return {status: 400, message: 'The name is too long: 255 bytes at most'};
    }

    if (error.type === 'entity.too.large') {
        return {status: 413, message: 'The text is too long: attach it as a file'};
    }
    if (error instanceof UserFriendlyError) {
        return {status: error.status || 400, message: error.message};
    }
    // Of the libraries, about the request: a broken address, a text that is not JSON.
    if ((error.status >= 400) && (error.status < 500)) {
        return {status: error.status, message: error.message};
    }
    // It may tell of the server what is nobody's business.
    return {status: 500, message: 'Something went wrong on the server: its log says what'};
}

// What can not be there is not there: a file below another one, or with a name longer than a disk
// takes. For a request that writes it is another matter, for that one could be helped.
function is_not_found({code, status}, method)
{
    const is_reading = (method === 'GET') || (method === 'HEAD');
    return (code === 'ENOENT') || (status === 404) || (is_reading && ['EISDIR', 'ENAMETOOLONG', 'ENOTDIR'].includes(code));
}

module.exports = express_error_handler;
