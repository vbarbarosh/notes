const assert = require('assert');
const fs = require('fs');
const fs_move_excl = require('./fs_move_excl');
const os = require('os');
const path = require('path');

describe('fs_move_excl', function () {
    const link = fs.promises.link;
    let root;

    beforeEach(function () {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-move-excl-'));
        fs.writeFileSync(path.join(root, 'source'), 'content');
    });

    afterEach(function () {
        fs.promises.link = link;
        fs.rmSync(root, {force: true, recursive: true});
    });

    for (const with_links of [true, false]) {
        describe(with_links ? 'with hard links' : 'without hard links', function () {
            beforeEach(function () {
                if (!with_links) {
                    fs.promises.link = async function () {
                        throw Object.assign(new Error('not supported'), {code: 'EPERM'});
                    };
                }
            });

            it('moves the file', async function () {
                await fs_move_excl(path.join(root, 'source'), path.join(root, 'target'));

                assert.deepEqual(fs.readdirSync(root), ['target']);
                assert.equal(fs.readFileSync(path.join(root, 'target'), 'utf8'), 'content');
            });

            it('leaves the file of another move that came first', async function () {
                const other_link = fs.promises.link;
                fs.promises.link = async function (source_file, target_file) {
                    fs.renameSync(source_file, target_file);
                    return other_link(source_file, target_file);
                };
                await assert.rejects(fs_move_excl(path.join(root, 'source'), path.join(root, 'target')), {code: 'ENOENT'});

                assert.equal(fs.readFileSync(path.join(root, 'target'), 'utf8'), 'content');
            });

            it('leaves both files alone when the name is taken', async function () {
                fs.writeFileSync(path.join(root, 'target'), 'first');
                await assert.rejects(fs_move_excl(path.join(root, 'source'), path.join(root, 'target')), {code: 'EEXIST'});

                assert.equal(fs.readFileSync(path.join(root, 'target'), 'utf8'), 'first');
                assert.equal(fs.readFileSync(path.join(root, 'source'), 'utf8'), 'content');
            });
        });
    }
});
