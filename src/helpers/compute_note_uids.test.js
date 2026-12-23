const assert = require('assert');
const compute_note_uids = require('./compute_note_uids');

const UID = '20260718_120000';

describe('compute_note_uids', function () {
    const cases = [
        {name: 'takes the name after a uid away', uids: {[UID]: UID, '20260719_120000-garden plan': '20260719_120000', 'recipes-soup': 'recipes', ideas: 'ideas'}},
        {name: 'leaves the uid to a note whose folder was copied', uids: {[`${UID}-old`]: `${UID}-old`, [UID]: UID, [`${UID}-b-c`]: `${UID}-b-c`}},
        {name: 'leaves the uid to a named folder that was copied', uids: {[`${UID}-garden-copy`]: `${UID}-garden-copy`, [`${UID}-garden`]: UID, [`${UID}-garden 2`]: `${UID}-garden 2`}},
        {name: 'gives the uid to none of several names that have only that in common', uids: {[`${UID}-garden`]: `${UID}-garden`, [`${UID}-house`]: `${UID}-house`, 'my-ideas': 'my-ideas', 'my-plans': 'my-plans'}},
        {name: 'takes no longer uid for a name', uids: {'20260718_1200001': '20260718_1200001', '20260718_120000': '20260718_120000', '20260718_1200002-a': '20260718_1200002'}},
        {name: 'has nothing for no folders', uids: {}},
    ];
    for (const {name, uids} of cases) {
        it(name, function () {
            assert.deepEqual(Object.fromEntries(compute_note_uids(Object.keys(uids))), uids);
            assert.deepEqual(Object.fromEntries(compute_note_uids(Object.keys(uids).reverse())), uids);
        });
    }
});
