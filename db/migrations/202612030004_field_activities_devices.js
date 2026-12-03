exports.up = async db => db.raw(`
  ALTER TABLE field_entries DROP CONSTRAINT field_entries_entry_type_check;
  ALTER TABLE field_entries ADD CONSTRAINT field_entries_entry_type_check CHECK(entry_type IN ('visit','people_served','business_metrics','activity'));
  ALTER TABLE field_entries
    ADD COLUMN record_format_version integer NOT NULL DEFAULT 1 CHECK(record_format_version IN (1,2)),
    ADD COLUMN activity_kind text CHECK(activity_kind IN ('education','household','construction','training','check_in')),
    ADD COLUMN activity_summary text,
    ADD COLUMN support_kind text,
    ADD COLUMN school_term text,
    ADD COLUMN work_status text CHECK(work_status IN ('in_progress','completed')),
    ADD COLUMN units_completed integer CHECK(units_completed >= 0),
    ADD COLUMN households_supported integer CHECK(households_supported >= 0),
    ADD COLUMN jobs_started integer CHECK(jobs_started >= 0),
    ADD COLUMN reporting_month text CHECK(reporting_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    ADD COLUMN next_steps text;
  CREATE TABLE field_devices (
    id uuid PRIMARY KEY, staff_id uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE, auth_version integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
    revoked_at timestamptz
  );
  CREATE INDEX field_devices_staff_idx ON field_devices(staff_id);
  CREATE INDEX field_devices_expiry_idx ON field_devices(expires_at);
  -- Only the exact starter records are examples. Keep them and their historical reports.
  UPDATE initiatives SET is_demo=true WHERE
    (id='10000000-0000-4000-8000-000000000001' AND slug='example-learning-project') OR
    (id='10000000-0000-4000-8000-000000000002' AND slug='example-water-project') OR
    (id='10000000-0000-4000-8000-000000000003' AND slug='example-community-business');
`);
exports.down = async () => { throw Error('Retain field reports and remembered-device records during application rollback.'); };
