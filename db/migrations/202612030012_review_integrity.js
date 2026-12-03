// Preserve existing access explicitly when separating code proposals and live approval.
exports.up = db => db.raw(`
  ALTER TABLE staff_users ADD COLUMN recovery_failed_attempts integer NOT NULL DEFAULT 0 CHECK(recovery_failed_attempts >= 0),
    ADD COLUMN recovery_locked_until timestamptz;
  ALTER TABLE inquiry_triage ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
  ALTER TABLE triage_overrides ADD COLUMN review_version integer;
  CREATE TABLE triage_reviews (
    id uuid PRIMARY KEY, inquiry_id uuid NOT NULL REFERENCES inquiry_triage(inquiry_id) ON DELETE CASCADE,
    version integer NOT NULL, staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    decision jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(inquiry_id, version)
  );
  UPDATE staff_roles SET permissions = permissions || '{"site.propose":true,"site.deploy":true}'::jsonb
    WHERE slug <> 'admin' AND permissions->>'content.edit' = 'true';
  UPDATE staff_users SET permission_override = permission_override || '{"site.propose":true,"site.deploy":true}'::jsonb
    WHERE permission_override->>'content.edit' = 'true';
  CREATE TABLE site_change_jobs (
    id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
    state text NOT NULL CHECK(state IN ('working','ready','failed')), message text NOT NULL,
    pr integer, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX site_change_one_working ON site_change_jobs(user_id) WHERE state = 'working';
`);
exports.down = async () => { throw Error('Keep review history and explicit access grants during application rollback.'); };
