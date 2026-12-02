// Content keys are unique per kind, not across kinds. A page section and a page photo can share a key
// (home-hero, about-founders); with one key for all kinds, whichever was saved second could never be created.
exports.up = async db => {
  await db.raw(`
    ALTER TABLE content_items DROP CONSTRAINT content_items_key_key;
    ALTER TABLE content_items ADD CONSTRAINT content_items_kind_key_key UNIQUE (kind, key);
  `);
};
// Rolling back fails if a page section and a photo already share a key; remove one of them first.
exports.down = async db => {
  await db.raw(`
    ALTER TABLE content_items DROP CONSTRAINT content_items_kind_key_key;
    ALTER TABLE content_items ADD CONSTRAINT content_items_key_key UNIQUE (key);
  `);
};
