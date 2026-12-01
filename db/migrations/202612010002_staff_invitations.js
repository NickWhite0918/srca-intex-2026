exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE staff_users ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version > 0),
      ADD COLUMN auth_version integer NOT NULL DEFAULT 1 CHECK(auth_version > 0);
    CREATE TABLE staff_invitations (
      id uuid PRIMARY KEY, email text NOT NULL CHECK(email = lower(email)), display_name text NOT NULL,
      role text NOT NULL CHECK(role IN ('admin','editor','viewer')), token_hash text NOT NULL UNIQUE,
      created_by uuid NOT NULL REFERENCES staff_users(id), created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL, accepted_at timestamptz, accepted_by uuid REFERENCES staff_users(id),
      revoked_at timestamptz, revoked_by uuid REFERENCES staff_users(id),
      version integer NOT NULL DEFAULT 1 CHECK(version > 0),
      CHECK(expires_at > created_at), CHECK(NOT (accepted_at IS NOT NULL AND revoked_at IS NOT NULL))
    );
    CREATE UNIQUE INDEX staff_invitations_pending_email_idx ON staff_invitations(email)
      WHERE accepted_at IS NULL AND revoked_at IS NULL;
    CREATE INDEX staff_invitations_created_idx ON staff_invitations(created_at DESC);
  `);
};
exports.down = async function down(db) {
  await db.raw('DROP TABLE staff_invitations; ALTER TABLE staff_users DROP COLUMN auth_version, DROP COLUMN version;');
};
