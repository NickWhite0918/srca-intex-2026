exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE consents ADD COLUMN subject_is_child boolean NOT NULL DEFAULT false;
    UPDATE consents SET subject_is_child = guardian_consent;
    ALTER TABLE consents ADD CONSTRAINT photo_consent_guardian_required CHECK (NOT subject_is_child OR guardian_consent);
    CREATE TABLE stories (
      id uuid PRIMARY KEY,
      entry_id uuid NOT NULL REFERENCES field_entries(id),
      title text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
      body text NOT NULL CHECK (length(body) BETWEEN 20 AND 5000),
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      created_by uuid NOT NULL REFERENCES staff_users(id),
      reviewed_by uuid REFERENCES staff_users(id),
      reviewed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX stories_public_idx ON stories(status, created_at DESC);
    CREATE TABLE story_consents (
      id uuid PRIMARY KEY,
      story_id uuid NOT NULL REFERENCES stories(id),
      person_name text NOT NULL,
      consented_by text NOT NULL,
      subject_is_child boolean NOT NULL DEFAULT false,
      guardian_consent boolean NOT NULL DEFAULT false,
      consented_at timestamptz NOT NULL,
      recorded_by uuid NOT NULL REFERENCES staff_users(id),
      withdrawn_at timestamptz,
      withdrawn_by uuid REFERENCES staff_users(id),
      CHECK (NOT subject_is_child OR guardian_consent),
      CHECK (subject_is_child OR NOT guardian_consent)
    );
    CREATE INDEX story_consents_story_idx ON story_consents(story_id);
  `);
};

exports.down = async function down(db) {
  await db.raw('DROP TABLE story_consents, stories; ALTER TABLE consents DROP CONSTRAINT photo_consent_guardian_required; ALTER TABLE consents DROP COLUMN subject_is_child');
};
