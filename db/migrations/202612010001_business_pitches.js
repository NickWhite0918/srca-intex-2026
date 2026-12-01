// Business idea pitches from the public Businesses page. Private to staff: never shown publicly.
// A pitch needs a phone number or an email, because many submitters will only have a phone.
exports.up = async function up(db) {
  await db.raw(`
    CREATE TABLE business_pitches (
      id uuid PRIMARY KEY,
      reference text NOT NULL UNIQUE,
      submitter_name text NOT NULL,
      phone text NOT NULL DEFAULT '',
      email text,
      province text NOT NULL,
      community text NOT NULL DEFAULT '',
      title text NOT NULL,
      idea text NOT NULL,
      customers text NOT NULL,
      needs text NOT NULL DEFAULT '',
      startup_cost_sbd numeric(12,2) CHECK (startup_cost_sbd >= 0),
      jobs_estimate integer CHECK (jobs_estimate BETWEEN 0 AND 1000),
      stage text NOT NULL CHECK (stage IN ('idea','started','running')),
      pillar_id text REFERENCES pillars(id),
      experience text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'New' CHECK (status IN ('New','Reviewing','Shortlisted','Not now')),
      staff_note text NOT NULL DEFAULT '',
      reviewed_by uuid REFERENCES staff_users(id),
      reviewed_at timestamptz,
      consented_at timestamptz NOT NULL,
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK (length(trim(submitter_name)) > 0 AND length(trim(title)) > 0),
      CHECK (email IS NULL OR email = lower(email)),
      CHECK (email IS NOT NULL OR length(trim(phone)) > 0)
    );
    CREATE INDEX business_pitches_status_idx ON business_pitches (status, created_at DESC);
  `);
};
exports.down = async function down(db) {
  await db.raw('DROP TABLE business_pitches');
};
