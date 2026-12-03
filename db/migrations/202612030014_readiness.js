exports.up = db => db.raw(`
  CREATE TABLE readiness_reviews (
    topic text PRIMARY KEY CHECK(topic IN ('policies','ownership','recovery','handoff')),
    evidence text NOT NULL DEFAULT '', confirmed boolean NOT NULL DEFAULT false,
    policy_version text, reviewed_by uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    reviewed_at timestamptz NOT NULL DEFAULT now()
  );
`);
exports.down = async () => { throw Error('Keep handoff acceptance evidence during application rollback.'); };
