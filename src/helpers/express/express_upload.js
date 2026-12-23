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
            await receive_file(req, res);
            await fn(req, res);
        }
        catch (error) {
            throw refusal_from_multer_error(error, {field, max_mb});
        }
        finally {
            await fs_rmf(`${temp_dir}/${temp_name}`).catch(ignore);
        }
    };
}

// With the reason, for whoever sent the request.
function refusal_from_multer_error(error, {field, max_mb})
{
    if (error.code === 'LIMIT_FILE_SIZE') {
        return new UserFriendlyError(`The file is larger than ${max_mb} MB`);
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE') {
        return new UserFriendlyError((error.field === field) ? 'A request takes one file' : `Send the file in the field "${field}"`);
    }
    return error;
}

module.exports = express_upload;
