exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE inquiries
      ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01',
      ADD COLUMN newsletter_opted_in_at timestamptz;
    ALTER TABLE business_pitches
      ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE consents
      ADD COLUMN publication_consent_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE story_consents
      ADD COLUMN publication_consent_version text NOT NULL DEFAULT 'pre-2026-12-01';
  `);
};

exports.down = async function down(db) {
  await db.raw(`
    ALTER TABLE story_consents DROP COLUMN publication_consent_version;
    ALTER TABLE consents DROP COLUMN publication_consent_version;
    ALTER TABLE business_pitches DROP COLUMN privacy_notice_version;
    ALTER TABLE inquiries DROP COLUMN newsletter_opted_in_at, DROP COLUMN privacy_notice_version;
  `);
};
