// Site photos become editable content: a "photo" content item holds one page photo (for example the home
// banner), and each revision stores the uploaded image's private storage key and alt text.
exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE content_items DROP CONSTRAINT content_items_kind_check;
    ALTER TABLE content_items ADD CONSTRAINT content_items_kind_check CHECK (kind IN ('page','business','story','photo'));
  `);
};
exports.down = async function down(db) {
  await db.raw(`
    DELETE FROM content_items WHERE kind = 'photo';
    ALTER TABLE content_items DROP CONSTRAINT content_items_kind_check;
    ALTER TABLE content_items ADD CONSTRAINT content_items_kind_check CHECK (kind IN ('page','business','story'));
  `);
};
