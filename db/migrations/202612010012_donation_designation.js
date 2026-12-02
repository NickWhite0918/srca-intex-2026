// A sponsorship gift ("A year of school") records what it was for. Ordinary gifts leave it empty.
exports.up = async db => {
  await db.raw(`ALTER TABLE donations ADD COLUMN designation text CHECK (designation IS NULL OR char_length(designation) BETWEEN 1 AND 120);`);
};
exports.down = async db => {
  await db.raw('ALTER TABLE donations DROP COLUMN designation;');
};
