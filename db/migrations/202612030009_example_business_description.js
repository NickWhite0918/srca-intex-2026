// The live Businesses page still showed the older starter wording "Sample business for testing employment and
// revenue reporting.", which migration 0007 didn't match. Reword only untouched starter text; client edits stay.
exports.up = async db => db.raw(`
  UPDATE initiatives SET summary = 'Example business showing how approved employment and revenue reports appear on the site.'
    WHERE id = '10000000-0000-4000-8000-000000000003' AND slug = 'example-community-business' AND summary LIKE 'Sample business for testing%';
  UPDATE initiatives SET summary = 'Example project showing how approved school-support results appear on the site.'
    WHERE id = '10000000-0000-4000-8000-000000000001' AND slug = 'example-learning-project' AND summary LIKE 'Sample project for testing%';
  UPDATE initiatives SET summary = 'Example project showing how approved water and shelter visits appear on the site.'
    WHERE id = '10000000-0000-4000-8000-000000000002' AND slug = 'example-water-project' AND summary LIKE 'Sample project for testing%';
`);
exports.down = async () => { throw Error('Retain corrected starter descriptions during application rollback.'); };
