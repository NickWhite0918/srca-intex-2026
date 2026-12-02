// Admin-issued password reset links. The link's secret is stored only as a SHA-256 hash, works once and
// expires after 24 hours. reset_mfa also clears the authenticator so a person who lost their phone re-enrolls.
exports.up = async db => {
  await db.raw(`
    CREATE TABLE staff_password_resets (
      id uuid PRIMARY KEY,
      staff_id uuid NOT NULL REFERENCES staff_users(id),
      token_hash text NOT NULL UNIQUE,
      reset_mfa boolean NOT NULL DEFAULT false,
      created_by uuid NOT NULL REFERENCES staff_users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      revoked_at timestamptz,
      revoked_by uuid REFERENCES staff_users(id),
      CHECK (expires_at > created_at),
      CHECK (NOT (used_at IS NOT NULL AND revoked_at IS NOT NULL))
    );
    CREATE UNIQUE INDEX staff_password_resets_open_idx ON staff_password_resets(staff_id) WHERE used_at IS NULL AND revoked_at IS NULL;
  `);
};
exports.down = async db => {
  await db.raw('DROP TABLE staff_password_resets;');
};
