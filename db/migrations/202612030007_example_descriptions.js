// Repair only the three untouched starter descriptions; preserve client edits and example labels.
exports.up = async db => db.raw(`
  UPDATE initiatives SET summary = 'Example project showing how approved school-support results appear on the site.'
    WHERE id='10000000-0000-4000-8000-000000000001' AND slug='example-learning-project' AND summary LIKE '%Replace with client-approved content%';
  UPDATE initiatives SET summary = 'Example project showing how approved water and shelter visits appear on the site.'
    WHERE id='10000000-0000-4000-8000-000000000002' AND slug='example-water-project' AND summary LIKE '%Replace with client-approved content%';
  UPDATE initiatives SET summary = 'Example business showing how approved employment and revenue reports appear on the site.'
    WHERE id='10000000-0000-4000-8000-000000000003' AND slug='example-community-business' AND summary LIKE '%Replace with client-approved content%';
`);
exports.down = async () => { throw Error('Retain corrected starter descriptions during application rollback.'); };
