-- Generated from the ordered migration history. For a NEW, EMPTY database only.
BEGIN;

    CREATE TABLE staff_users (
      id uuid PRIMARY KEY, email text NOT NULL UNIQUE CHECK (email = lower(email)),
      display_name text NOT NULL, password_hash text NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','editor','viewer')),
      mfa_secret text, mfa_last_counter bigint, active boolean NOT NULL DEFAULT true,
      failed_attempts integer NOT NULL DEFAULT 0, locked_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE sessions (sid varchar PRIMARY KEY, sess json NOT NULL, expire timestamptz NOT NULL);
    CREATE INDEX sessions_expire_idx ON sessions(expire);
    CREATE TABLE pillars (id text PRIMARY KEY, name text NOT NULL UNIQUE);
    INSERT INTO pillars VALUES ('education','Education'),('basic-needs','Basic human needs'),('job-creation','Job creation');
    CREATE TABLE initiatives (
      id uuid PRIMARY KEY, slug text NOT NULL UNIQUE, name text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('project','business')), pillar_id text NOT NULL REFERENCES pillars(id),
      summary text NOT NULL DEFAULT '', locality text NOT NULL DEFAULT '',
      public_latitude numeric(8,5) CHECK(public_latitude BETWEEN -90 AND 90),
      public_longitude numeric(9,5) CHECK(public_longitude BETWEEN -180 AND 180),
      is_demo boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE contacts (
      id uuid PRIMARY KEY, email text NOT NULL UNIQUE CHECK(email = lower(email)),
      display_name text NOT NULL, phone text, organization text, organization_role text, country text NOT NULL,
      type text NOT NULL CHECK(type IN ('donor','funder','university','business','volunteer','other')),
      status text NOT NULL DEFAULT 'New' CHECK(status IN ('New','Contacted','In conversation','Partner/Donor','Closed')),
      owner_id uuid REFERENCES staff_users(id), created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE inquiries (
      id uuid PRIMARY KEY, contact_id uuid NOT NULL REFERENCES contacts(id),
      inquiry_type text NOT NULL, message text NOT NULL, source_page text NOT NULL,
      giving_range text, university_program text, newsletter_opt_in boolean NOT NULL DEFAULT false,
      consented_at timestamptz NOT NULL, staff_responded_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX inquiries_contact_idx ON inquiries(contact_id, created_at DESC);
    CREATE TABLE inquiry_pillars (inquiry_id uuid REFERENCES inquiries(id) ON DELETE CASCADE, pillar_id text REFERENCES pillars(id), PRIMARY KEY(inquiry_id,pillar_id));
    CREATE TABLE inquiry_support_types (inquiry_id uuid REFERENCES inquiries(id) ON DELETE CASCADE, support_type text NOT NULL, PRIMARY KEY(inquiry_id,support_type));
    CREATE TABLE contact_notes (id uuid PRIMARY KEY, contact_id uuid NOT NULL REFERENCES contacts(id), author_id uuid REFERENCES staff_users(id), body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE field_entries (
      id uuid PRIMARY KEY, initiative_id uuid NOT NULL REFERENCES initiatives(id),
      recorded_by uuid NOT NULL REFERENCES staff_users(id), occurred_on date NOT NULL,
      entry_type text NOT NULL CHECK(entry_type IN ('visit','people_served','business_metrics')),
      people_served integer CHECK(people_served >= 0), employees integer CHECK(employees >= 0),
      hours numeric(12,2) CHECK(hours >= 0), monthly_revenue numeric(14,2) CHECK(monthly_revenue >= 0),
      latitude numeric(8,5) CHECK(latitude BETWEEN -90 AND 90), longitude numeric(9,5) CHECK(longitude BETWEEN -180 AND 180),
      location_unavailable_reason text, note text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      version integer NOT NULL DEFAULT 1, submission_hash text NOT NULL,
      reviewed_by uuid REFERENCES staff_users(id), reviewed_at timestamptz, review_note text,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((latitude IS NOT NULL AND longitude IS NOT NULL) OR length(location_unavailable_reason) > 0),
      CHECK (entry_type <> 'people_served' OR people_served IS NOT NULL)
    );
    CREATE INDEX entries_review_idx ON field_entries(status, created_at DESC);
    CREATE TABLE consents (
      id uuid PRIMARY KEY, entry_id uuid NOT NULL REFERENCES field_entries(id),
      person_name text NOT NULL, consented_by text NOT NULL, guardian_consent boolean NOT NULL DEFAULT false,
      consented_at timestamptz NOT NULL, recorded_by uuid NOT NULL REFERENCES staff_users(id),
      withdrawn_at timestamptz, withdrawn_by uuid REFERENCES staff_users(id)
    );
    CREATE TABLE entry_assets (
      id uuid PRIMARY KEY, entry_id uuid NOT NULL REFERENCES field_entries(id),
      alt_text text NOT NULL, has_people boolean NOT NULL, object_key text UNIQUE,
      uploaded_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE asset_consents (asset_id uuid REFERENCES entry_assets(id), consent_id uuid REFERENCES consents(id), PRIMARY KEY(asset_id, consent_id));
    CREATE TABLE audit_events (
      id bigserial PRIMARY KEY, actor_id uuid REFERENCES staff_users(id), action text NOT NULL,
      entity_type text NOT NULL, entity_id text, detail jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE sync_conflicts (id uuid PRIMARY KEY, entry_id uuid NOT NULL REFERENCES field_entries(id), submitted_by uuid NOT NULL REFERENCES staff_users(id), candidate jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz);
    CREATE TABLE request_limits (key text PRIMARY KEY, hits integer NOT NULL, reset_at timestamptz NOT NULL);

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

    ALTER TABLE inquiries
      ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01',
      ADD COLUMN newsletter_opted_in_at timestamptz;
    ALTER TABLE business_pitches
      ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE consents
      ADD COLUMN publication_consent_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE story_consents
      ADD COLUMN publication_consent_version text NOT NULL DEFAULT 'pre-2026-12-01';

INSERT INTO initiatives (id,slug,name,pillar_id,kind,locality,public_latitude,public_longitude,summary) VALUES ('10000000-0000-4000-8000-000000000001','example-learning-project','Example learning project','education','project','Honiara','-9.43','159.95','Sample project for testing the education workflow. Replace with client-approved content.') ON CONFLICT(id) DO NOTHING;
INSERT INTO initiatives (id,slug,name,pillar_id,kind,locality,public_latitude,public_longitude,summary) VALUES ('10000000-0000-4000-8000-000000000002','example-water-project','Example water project','basic-needs','project','Guadalcanal','-9.5','160.1','Sample project for testing field visits and approved results.') ON CONFLICT(id) DO NOTHING;
INSERT INTO initiatives (id,slug,name,pillar_id,kind,locality,public_latitude,public_longitude,summary) VALUES ('10000000-0000-4000-8000-000000000003','example-community-business','Example community business','job-creation','business','Honiara','-9.43','159.96','Sample business for testing employment and revenue reporting.') ON CONFLICT(id) DO NOTHING;
COMMIT;
