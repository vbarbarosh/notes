const UserFriendlyError = require('@vbarbarosh/node-helpers/src/errors/UserFriendlyError');
const crypto = require('crypto');
const fs_mkdirp = require('@vbarbarosh/node-helpers/src/fs_mkdirp');
const fs_rmf = require('@vbarbarosh/node-helpers/src/fs_rmf');
const ignore = require('@vbarbarosh/node-helpers/src/ignore');
const multer = require('multer');
const {promisify} = require('util');

// The handler of a route which takes one file, sent as `field`. The file comes into the user's
// temp-uploads/, and `fn` moves it from there to its place. Whatever happens, nothing of it stays
// there: not the file of a request that `fn` refuses, nor the part of one that the disk has no room
// for, which multer may leave.
function express_upload({field, max_mb}, fn)
{
    return async function (req, res) {
        const temp_dir = `${req.user_dir}/temp-uploads`;
        const temp_name = crypto.randomUUID();
        const receive_file = promisify(multer({
            storage: multer.diskStorage({
                destination: (_, __, callback) => fs_mkdirp(temp_dir).then(() => callback(null, temp_dir), callback),
                filename: (_, __, callback) => callback(null, temp_name),
            }),
            defParamCharset: 'utf8',
            limits: {fileSize: max_mb*1024*1024},
            preservePath: true,
        }).single(field));
        try {
            await receive_file(req, res).catch(e => Promise.reject(refusal_from_multer_error(e, {field, max_mb})));
            await fn(req, res);
        }
        finally {
            await fs_rmf(`${temp_dir}/${temp_name}`).catch(ignore);
        }
    };
}

// With the reason, for whoever sent the request.
function refusal_from_multer_error(error, {field, max_mb})
{
    switch (error.code) {
    case 'LIMIT_FILE_SIZE':
        return Object.assign(new UserFriendlyError(`The file is larger than ${max_mb} MB`), {status: 413});
    case 'LIMIT_UNEXPECTED_FILE':
        return new UserFriendlyError((error.field === field) ? 'A request takes one file' : `Send the file in the field "${field}"`);
    }
    // One of the disk says nothing about the request. The others do: a form cut short, one without a boundary.
    return error.syscall ? error : new UserFriendlyError(error.message);
}

module.exports = express_upload;
