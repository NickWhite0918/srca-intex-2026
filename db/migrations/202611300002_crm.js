exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE contacts
      ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN archived_at timestamptz,
      ADD COLUMN archived_by uuid REFERENCES staff_users(id);
    CREATE INDEX contacts_pipeline_idx ON contacts (archived_at, status, updated_at DESC, id);
    CREATE TABLE contact_people (
      id uuid PRIMARY KEY, contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      display_name text NOT NULL, organization_role text NOT NULL DEFAULT '', email text, phone text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (length(trim(display_name)) > 0), CHECK (email IS NULL OR email = lower(email)),
      CHECK (email IS NOT NULL OR length(trim(phone)) > 0), UNIQUE (contact_id, email)
    );
    CREATE INDEX contact_people_parent_idx ON contact_people(contact_id);
    ALTER TABLE inquiries ADD COLUMN sender_name text, ADD COLUMN sender_email text,
      ADD COLUMN sender_snapshot_source text NOT NULL DEFAULT 'legacy_contact'
        CHECK (sender_snapshot_source IN ('submitted', 'legacy_contact'));
    UPDATE inquiries i SET sender_name = c.display_name, sender_email = c.email,
      sender_snapshot_source = 'legacy_contact' FROM contacts c WHERE c.id = i.contact_id;
    ALTER TABLE inquiries ADD CONSTRAINT inquiries_submitted_sender_check CHECK
      (sender_snapshot_source <> 'submitted' OR (sender_name IS NOT NULL AND sender_email IS NOT NULL));
  `);
};
exports.down = async function down(db) {
  await db.raw(`ALTER TABLE inquiries DROP COLUMN sender_name, DROP COLUMN sender_email, DROP COLUMN sender_snapshot_source;
    DROP TABLE contact_people; DROP INDEX contacts_pipeline_idx;
    ALTER TABLE contacts DROP COLUMN version, DROP COLUMN updated_at, DROP COLUMN archived_at, DROP COLUMN archived_by;`);
};
