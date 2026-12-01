exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE inquiries ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01', ADD COLUMN newsletter_opted_in_at timestamptz;
    ALTER TABLE business_pitches ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE consents ADD COLUMN subject_is_child boolean NOT NULL DEFAULT false, ADD COLUMN publication_consent_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE consents ADD CONSTRAINT photo_consent_guardian_required CHECK (NOT subject_is_child OR guardian_consent);
    CREATE TABLE story_consents (
      id uuid PRIMARY KEY, content_item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
      person_name text NOT NULL, consented_by text NOT NULL,
      subject_is_child boolean NOT NULL DEFAULT false, guardian_consent boolean NOT NULL DEFAULT false,
      consented_at timestamptz NOT NULL, publication_consent_version text NOT NULL,
      recorded_by uuid NOT NULL REFERENCES staff_users(id), withdrawn_at timestamptz, withdrawn_by uuid REFERENCES staff_users(id),
      CHECK (NOT subject_is_child OR guardian_consent), CHECK (subject_is_child OR NOT guardian_consent)
    );
    CREATE INDEX story_consents_item_idx ON story_consents(content_item_id);
  `);
};
exports.down = async function down(db) {
  await db.raw(`
    DROP TABLE story_consents;
    ALTER TABLE consents DROP CONSTRAINT photo_consent_guardian_required;
    ALTER TABLE consents DROP COLUMN publication_consent_version, DROP COLUMN subject_is_child;
    ALTER TABLE business_pitches DROP COLUMN privacy_notice_version;
    ALTER TABLE inquiries DROP COLUMN newsletter_opted_in_at, DROP COLUMN privacy_notice_version;
  `);
};
