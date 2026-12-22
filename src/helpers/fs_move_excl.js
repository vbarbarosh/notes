const fs = require('fs');

// Moves a file to a name nothing has yet, or fails with EEXIST and leaves it
// where it is. Two moves to one name never both succeed.
async function fs_move_excl(source_file, target_file)
{
    try {
        await fs.promises.link(source_file, target_file);
    }
    catch (error) {
        if (error.code === 'EEXIST' || error.code === 'ENOENT') {
            throw error;
        }
        // Another volume, or a file system without hard links. A failed copy
        // removes its own part; by then `target_file` may be another move's.
        await fs.promises.copyFile(source_file, target_file, fs.constants.COPYFILE_EXCL);
    }
    await fs.promises.unlink(source_file);
}

module.exports = fs_move_excl;
