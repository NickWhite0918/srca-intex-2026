// AI inquiry triage (src/triage.js): one suggestion per inquiry, the staff decision, and a log of overrides.
// Only predictions are stored, never a copy of the message.
exports.up = async db => db.raw(`
  CREATE TABLE inquiry_triage (
    inquiry_id uuid PRIMARY KEY REFERENCES inquiries(id) ON DELETE CASCADE,
    contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    model_version text NOT NULL,
    predicted_type text NOT NULL CHECK (predicted_type IN ('donor','funder','university','business','volunteer','other')),
    type_confidence numeric(4,3) NOT NULL CHECK (type_confidence BETWEEN 0 AND 1),
    predicted_pillar text NOT NULL CHECK (predicted_pillar IN ('education','basic-needs','job-creation','none')),
    pillar_confidence numeric(4,3) NOT NULL CHECK (pillar_confidence BETWEEN 0 AND 1),
    predicted_value text NOT NULL CHECK (predicted_value IN ('high','medium','low')),
    value_reasons jsonb NOT NULL DEFAULT '[]',
    predicted_spam boolean NOT NULL,
    spam_score numeric(4,3) NOT NULL CHECK (spam_score BETWEEN 0 AND 1),
    spam_reasons jsonb NOT NULL DEFAULT '[]',
    suggested_owner_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    owner_reason text,
    final_type text CHECK (final_type IN ('donor','funder','university','business','volunteer','other')),
    final_pillar text CHECK (final_pillar IN ('education','basic-needs','job-creation','none')),
    final_value text CHECK (final_value IN ('high','medium','low')),
    final_spam boolean,
    final_owner_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    reviewed_by uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX inquiry_triage_contact_idx ON inquiry_triage (contact_id, created_at DESC);
  CREATE TABLE triage_overrides (
    id uuid PRIMARY KEY,
    inquiry_id uuid NOT NULL REFERENCES inquiry_triage(inquiry_id) ON DELETE CASCADE,
    field text NOT NULL CHECK (field IN ('type','pillar','value','spam','owner')),
    predicted text,
    chosen text,
    staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX triage_overrides_created_idx ON triage_overrides (created_at DESC);
`);
exports.down = async db => db.raw('DROP TABLE triage_overrides; DROP TABLE inquiry_triage;');
