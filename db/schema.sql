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

    CREATE TABLE content_items (
      id uuid PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('page','business','story')),
      key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
      label text NOT NULL,
      initiative_id uuid REFERENCES initiatives(id),
      published_revision_id uuid,
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_by uuid REFERENCES staff_users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((kind = 'business') = (initiative_id IS NOT NULL))
    );
    CREATE UNIQUE INDEX content_items_business_idx ON content_items(initiative_id) WHERE initiative_id IS NOT NULL;
    CREATE TABLE content_revisions (
      id uuid PRIMARY KEY,
      item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
      number integer NOT NULL CHECK (number > 0),
      fields jsonb NOT NULL,
      state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','in_review','published','retired')),
      change_note text NOT NULL DEFAULT '',
      restored_from integer,
      created_by uuid NOT NULL REFERENCES staff_users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      submitted_by uuid REFERENCES staff_users(id),
      submitted_at timestamptz,
      published_by uuid REFERENCES staff_users(id),
      published_at timestamptz,
      UNIQUE (item_id, number)
    );
    CREATE INDEX content_revisions_item_idx ON content_revisions(item_id, number DESC);
    ALTER TABLE content_items ADD CONSTRAINT content_items_published_fk
      FOREIGN KEY (published_revision_id) REFERENCES content_revisions(id) DEFERRABLE INITIALLY DEFERRED;

    CREATE TABLE donations (
      id uuid PRIMARY KEY,
      stripe_session_id text NOT NULL UNIQUE CHECK (stripe_session_id ~ '^cs_(test|live)_[A-Za-z0-9]+$'),
      stripe_reference text,
      frequency text NOT NULL CHECK (frequency IN ('once','monthly')),
      amount_cents integer NOT NULL CHECK (amount_cents > 0),
      currency text NOT NULL DEFAULT 'usd' CHECK (currency ~ '^[a-z]{3}$'),
      donor_name text,
      donor_email text CHECK (donor_email IS NULL OR donor_email = lower(donor_email)),
      contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
      livemode boolean NOT NULL,
      received_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX donations_received_idx ON donations(received_at DESC);

    ALTER TABLE contacts ADD COLUMN email_drafts_enabled boolean NOT NULL DEFAULT true,
      ADD COLUMN sms_drafts_enabled boolean NOT NULL DEFAULT true;
    CREATE TABLE communication_settings (
      id integer PRIMARY KEY CHECK(id=1), version integer NOT NULL DEFAULT 1 CHECK(version>0),
      slack_enabled boolean NOT NULL DEFAULT false, webhook_encrypted text,
      workspace_label text NOT NULL DEFAULT '', channel_label text NOT NULL DEFAULT '',
      on_lead boolean NOT NULL DEFAULT true, on_inquiry boolean NOT NULL DEFAULT false,
      on_donation boolean NOT NULL DEFAULT true, on_assignment boolean NOT NULL DEFAULT false,
      email_drafts_enabled boolean NOT NULL DEFAULT true, sms_drafts_enabled boolean NOT NULL DEFAULT true,
      signature text NOT NULL DEFAULT 'Solomon Rise & Care Association',
      updated_by uuid REFERENCES staff_users(id), updated_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO communication_settings(id) VALUES(1);
    CREATE TABLE message_templates (
      type text PRIMARY KEY CHECK(type IN ('donor','funder','university','business','volunteer','other','donation')),
      subject text NOT NULL, email_body text NOT NULL, sms_body text NOT NULL,
      version integer NOT NULL DEFAULT 1 CHECK(version>0), updated_by uuid REFERENCES staff_users(id),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE notification_outbox (
      id uuid PRIMARY KEY, event_key text NOT NULL UNIQUE,
      kind text NOT NULL CHECK(kind IN ('lead','inquiry','donation','assignment')),
      entity_id uuid NOT NULL, contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
      status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed','skipped')),
      attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), next_attempt_at timestamptz NOT NULL DEFAULT now(),
      sent_at timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX notification_outbox_pending_idx ON notification_outbox(next_attempt_at) WHERE status='pending';
  INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES ('donor','Thank you for your interest in supporting SRCA','Hello {name},

Thank you for your interest in supporting our work. What impact area matters most to you, and when would be a good time to talk?

Kind regards,
{owner_name}
{signature}','Hello {name}, Thank you for your interest in supporting our work. What impact area matters most to you, and when would be a good time to talk? — {owner_name}, SRCA');INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES ('funder','Exploring a funding partnership with SRCA','Hello {name},

Thank you for considering a funding partnership. Could you share your priorities, funding criteria and timeline?

Kind regards,
{owner_name}
{signature}','Hello {name}, Thank you for considering a funding partnership. Could you share your priorities, funding criteria and timeline? — {owner_name}, SRCA');INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES ('university','Your university project with SRCA','Hello {name},

We would love to learn about your program, project goals and academic timeline. When could we discuss a suitable project?

Kind regards,
{owner_name}
{signature}','Hello {name}, We would love to learn about your program, project goals and academic timeline. When could we discuss a suitable project? — {owner_name}, SRCA');INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES ('business','Working together with SRCA','Hello {name},

Thank you for reaching out about a business partnership. Could you share what your organization does and how you would like to work together?

Kind regards,
{owner_name}
{signature}','Hello {name}, Thank you for reaching out about a business partnership. Could you share what your organization does and how you would like to work together? — {owner_name}, SRCA');INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES ('volunteer','Thank you for offering to volunteer','Hello {name},

Thank you for offering your time and skills. What would you like to help with, and when are you available?

Kind regards,
{owner_name}
{signature}','Hello {name}, Thank you for offering your time and skills. What would you like to help with, and when are you available? — {owner_name}, SRCA');INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES ('other','Thank you for contacting SRCA','Hello {name},

Thank you for getting in touch. We have received your inquiry and would like to learn more about how we can help.

Kind regards,
{owner_name}
{signature}','Hello {name}, Thank you for getting in touch. We have received your inquiry and would like to learn more about how we can help. — {owner_name}, SRCA');INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES ('donation','Thank you for your gift to SRCA','Hello {name},

Thank you for your gift and for supporting our community work. We appreciate your generosity. Please let us know if you have any questions.

Kind regards,
{owner_name}
{signature}','Hello {name}, Thank you for your gift and for supporting our community work. We appreciate your generosity. Please let us know if you have any questions. — {owner_name}, SRCA');
    ALTER TABLE inquiries ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01', ADD COLUMN newsletter_opted_in_at timestamptz;
    ALTER TABLE business_pitches ADD COLUMN privacy_notice_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE consents ADD COLUMN subject_is_child boolean NOT NULL DEFAULT false, ADD COLUMN publication_consent_version text NOT NULL DEFAULT 'pre-2026-12-01';
    ALTER TABLE consents ADD CONSTRAINT photo_consent_guardian_required CHECK (NOT subject_is_child OR guardian_consent);
    CREATE TABLE story_consents (
      id uuid PRIMARY KEY, content_item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
      person_name text NOT NULL, consented_by text NOT NULL,
      subject_is_child boolean NOT NULL DEFAULT false, guardian_consent boolean NOT NULL DEFAULT false,
      consented_at timestamptz NOT NULL, publication_consent_version text NOT NULL,
      recorded_by uuid NOT NULL REFERENCES staff_users(id), withdrawn_at timestamptz, withdrawn_by uuid REFERENCES staff_users(id),
      CHECK (NOT subject_is_child OR guardian_consent), CHECK (subject_is_child OR NOT guardian_consent)
    );
    CREATE INDEX story_consents_item_idx ON story_consents(content_item_id);
  CREATE TABLE staff_roles (
    slug text PRIMARY KEY CHECK(slug ~ '^[a-z][a-z0-9-]{0,59}$'), name text NOT NULL,
    permissions jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(permissions)='object'),
    version integer NOT NULL DEFAULT 1 CHECK(version>0), updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
  );INSERT INTO staff_roles(slug,name,permissions) VALUES ('admin','Admin','{}');INSERT INTO staff_roles(slug,name,permissions) VALUES ('editor','Editor (existing)','{"crm.view":true,"crm.create":true,"crm.edit":true,"crm.contact":true,"crm.archive":true,"crm.all":true,"crm.assign":true,"donors.view":true,"donations.view":true,"field.view":true,"field.submit":true,"field.all":true,"field.review":true,"field.consent":true,"field.conflicts":true,"pitches.view":true,"pitches.edit":true,"content.view":true,"content.edit":true,"content.publish":true,"roadmap.view":true}');INSERT INTO staff_roles(slug,name,permissions) VALUES ('viewer','Viewer','{"content.view":true,"roadmap.view":true}');INSERT INTO staff_roles(slug,name,permissions) VALUES ('crm-manager','CRM manager','{"crm.view":true,"crm.create":true,"crm.edit":true,"crm.contact":true,"crm.archive":true,"crm.all":true,"crm.assign":true,"donors.view":true,"donations.view":true}');INSERT INTO staff_roles(slug,name,permissions) VALUES ('relationship-staff','Relationship staff','{"crm.view":true,"crm.create":true,"crm.edit":true,"crm.contact":true,"donors.view":true,"donations.view":true}');INSERT INTO staff_roles(slug,name,permissions) VALUES ('field-worker','Field worker','{"field.view":true,"field.submit":true}');INSERT INTO staff_roles(slug,name,permissions) VALUES ('field-reviewer','Field reviewer','{"field.view":true,"field.all":true,"field.review":true,"field.consent":true,"field.conflicts":true}');INSERT INTO staff_roles(slug,name,permissions) VALUES ('content-editor','Content editor','{"content.view":true,"content.edit":true}');ALTER TABLE staff_users DROP CONSTRAINT staff_users_role_check;
    ALTER TABLE staff_invitations DROP CONSTRAINT staff_invitations_role_check;
    ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_fk FOREIGN KEY(role) REFERENCES staff_roles(slug);
    ALTER TABLE staff_invitations ADD CONSTRAINT staff_invitations_role_fk FOREIGN KEY(role) REFERENCES staff_roles(slug);
    ALTER TABLE staff_users ADD COLUMN permission_override jsonb CHECK(permission_override IS NULL OR jsonb_typeof(permission_override)='object');
    CREATE TABLE contact_access (
      contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      staff_id uuid NOT NULL REFERENCES staff_users(id), access text NOT NULL CHECK(access IN ('view','edit')),
      granted_by uuid REFERENCES staff_users(id), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(contact_id,staff_id)
    );
    CREATE INDEX contact_access_staff_idx ON contact_access(staff_id,contact_id);
    ALTER TABLE communication_settings ADD COLUMN slack_join_url text, ADD COLUMN slack_channel_url text NOT NULL DEFAULT 'https://app.slack.com/client/T0CND8K4K8B/C0CNHGZKA4E';
    CREATE FUNCTION protect_admin_role() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF OLD.slug='admin' THEN RAISE EXCEPTION 'Admin role is permanently protected'; END IF;
      RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER staff_roles_protect_admin BEFORE UPDATE OR DELETE ON staff_roles FOR EACH ROW EXECUTE FUNCTION protect_admin_role();
    ALTER TABLE content_items DROP CONSTRAINT content_items_kind_check;
    ALTER TABLE content_items ADD CONSTRAINT content_items_kind_check CHECK (kind IN ('page','business','story','photo'));

    CREATE TABLE photo_uploads (
      asset_id uuid PRIMARY KEY REFERENCES entry_assets(id) ON DELETE CASCADE,
      total_bytes integer NOT NULL CHECK (total_bytes BETWEEN 1 AND 5242880),
      received_bytes integer NOT NULL DEFAULT 0 CHECK (received_bytes BETWEEN 0 AND total_bytes),
      data bytea NOT NULL DEFAULT ''::bytea,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE sync_conflicts
      ADD COLUMN candidate_hash text,
      ADD COLUMN resolution text CHECK (resolution IN ('kept_current', 'used_incoming')),
      ADD COLUMN resolved_by uuid REFERENCES staff_users(id),
      ADD COLUMN resolution_note text,
      ADD COLUMN previous jsonb,
      ADD CONSTRAINT sync_conflicts_resolution_complete CHECK (resolution IS NULL OR resolved_at IS NOT NULL);
    CREATE INDEX sync_conflicts_open_idx ON sync_conflicts(entry_id, candidate_hash) WHERE resolved_at IS NULL;
  ALTER TABLE staff_roles ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid;
    ALTER TABLE content_items DROP CONSTRAINT content_items_key_key;
    ALTER TABLE content_items ADD CONSTRAINT content_items_kind_key_key UNIQUE (kind, key);
  ALTER TABLE donations ADD COLUMN designation text CHECK (designation IS NULL OR char_length(designation) BETWEEN 1 AND 120);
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

    ALTER TABLE contacts ALTER COLUMN email DROP NOT NULL;
    INSERT INTO contacts(id,email,display_name,country,type,status)
      SELECT gen_random_uuid(), source.email, coalesce(source.name,source.email), 'Not given','donor','New'
      FROM (SELECT DISTINCT ON (lower(trim(donor_email))) lower(trim(donor_email)) email,
        nullif(trim(donor_name),'') name FROM donations WHERE contact_id IS NULL
        AND donor_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' ORDER BY lower(trim(donor_email)),received_at DESC) source
      ON CONFLICT(email) DO NOTHING;
    UPDATE donations d SET contact_id=c.id FROM contacts c
      WHERE d.contact_id IS NULL AND c.email=lower(trim(d.donor_email));
    DO $$ DECLARE gift record; lead_id uuid;
    BEGIN
      FOR gift IN SELECT id,donor_name FROM donations WHERE contact_id IS NULL LOOP
        INSERT INTO contacts(id,email,display_name,country,type,status)
          VALUES(gen_random_uuid(),NULL,coalesce(nullif(trim(gift.donor_name),''),'Online donor'),'Not given','donor','New') RETURNING id INTO lead_id;
        UPDATE donations SET contact_id=lead_id WHERE id=gift.id;
      END LOOP;
    END $$;

    ALTER TABLE field_entries ADD CONSTRAINT field_entries_location_pair_or_reason_check
      CHECK (
        (latitude IS NOT NULL AND longitude IS NOT NULL)
        OR (
          latitude IS NULL AND longitude IS NULL
          AND coalesce(location_unavailable_reason ~ '[^[:space:]]', false)
        )
      );

-- Worksheet references use new surrogate keys. Existing application keys stay in place.
SET LOCAL lock_timeout = '2s';
ALTER TABLE contacts ADD COLUMN contact_key bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE;
ALTER TABLE staff_users ADD COLUMN staff_key bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE;
ALTER TABLE initiatives ADD COLUMN initiative_key bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE;
ALTER TABLE inquiries ADD COLUMN inquiry_key bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE;
ALTER TABLE field_entries ADD COLUMN field_entry_key bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE;
ALTER TABLE inquiry_pillars ADD COLUMN inquiry_pillar_key bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE;
ALTER TABLE inquiry_support_types ADD COLUMN inquiry_support_key bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE;

CREATE TABLE inquiry_note (
    inquiry_note_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    inquiry_key bigint NOT NULL,
    follow_up_id text NOT NULL,
    follow_up_date date,
    follow_up_note text,
    UNIQUE (follow_up_id)
);

CREATE TABLE organization (
    organization_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    organization text NOT NULL,
    org_sector text,
    UNIQUE (organization)
);

CREATE TABLE crm_case (
    crm_case_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    crm_ref text NOT NULL,
    inquiry_key bigint NOT NULL,
    crm_contact_preference text,
    crm_closure_outcome text,
    crm_closed_at date,
    UNIQUE (crm_ref)
);

CREATE TABLE crm_interaction (
    crm_interaction_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    crm_case_key bigint NOT NULL,
    crm_interaction_at timestamp NOT NULL,
    crm_interaction_channel text,
    UNIQUE (crm_case_key, crm_interaction_at)
);

CREATE TABLE crm_task (
    crm_task_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    crm_case_key bigint NOT NULL,
    task_number integer NOT NULL,
    owner_staff_key bigint NOT NULL,
    crm_task_due_date date,
    crm_task_completed_date date,
    crm_next_step text,
    UNIQUE (crm_case_key, task_number)
);

CREATE TABLE outbound_email (
    message_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    message_ref text NOT NULL,
    inquiry_key bigint NOT NULL,
    email_subject text,
    email_send_status text,
    email_delivered_at timestamp,
    UNIQUE (message_ref)
);

CREATE TABLE opportunity (
    opportunity_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    opportunity_ref text NOT NULL,
    initiative_key bigint NOT NULL,
    opportunity_deadline date,
    opportunity_window_start date,
    opportunity_window_end date,
    UNIQUE (opportunity_ref)
);

CREATE TABLE application (
    application_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    application_ref text NOT NULL,
    inquiry_key bigint NOT NULL,
    opportunity_key bigint NOT NULL,
    application_submitted_at timestamp,
    application_status text,
    applicant_consent boolean,
    UNIQUE (application_ref)
);

CREATE TABLE application_review (
    application_review_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    review_ref text NOT NULL,
    application_key bigint NOT NULL,
    reviewer_staff_key bigint NOT NULL,
    application_decision text,
    applicant_notified_at timestamp,
    UNIQUE (review_ref)
);

CREATE TABLE university_project (
    university_project_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    university_project_ref text NOT NULL,
    application_key bigint NOT NULL,
    university_project_scope text,
    UNIQUE (university_project_ref)
);

CREATE TABLE project_milestone (
    milestone_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    university_project_key bigint NOT NULL,
    university_milestone text NOT NULL,
    university_milestone_due_date date,
    university_milestone_status text,
    UNIQUE (university_project_key, university_milestone)
);

CREATE TABLE project_report (
    project_report_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    university_project_key bigint NOT NULL,
    university_progress_report text NOT NULL,
    university_report_status text,
    UNIQUE (university_project_key, university_progress_report)
);

CREATE TABLE accountability_document (
    accountability_document_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    accountability_document_ref text NOT NULL,
    accountability_title text,
    accountability_period integer,
    accountability_document_link text,
    UNIQUE (accountability_document_ref)
);

CREATE TABLE entry_document (
    entry_document_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    field_entry_key bigint NOT NULL,
    accountability_document_key bigint NOT NULL,
    UNIQUE (field_entry_key, accountability_document_key)
);

CREATE TABLE metric_definition (
    metric_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    metric_name text NOT NULL,
    metric_unit text,
    metric_aggregation_rule text,
    UNIQUE (metric_name)
);

CREATE TABLE metric_observation (
    metric_observation_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    field_entry_key bigint NOT NULL,
    metric_key bigint NOT NULL,
    metric_value numeric,
    metric_period_start date,
    metric_period_end date,
    metric_inclusion_status text,
    metric_inclusion_note text,
    metric_approval_status text,
    UNIQUE (field_entry_key, metric_key)
);

CREATE TABLE story (
    story_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    story_ref text NOT NULL,
    field_entry_key bigint NOT NULL,
    story_slug text,
    UNIQUE (story_ref)
);

CREATE TABLE story_version (
    story_version_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    story_key bigint NOT NULL,
    story_version integer NOT NULL,
    story_title text,
    story_version_at timestamp,
    story_consent_check text,
    story_review_event text,
    UNIQUE (story_key, story_version)
);

CREATE TABLE story_media (
    story_media_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    story_version_key bigint NOT NULL,
    photo_key bigint NOT NULL,
    UNIQUE (story_version_key, photo_key)
);

CREATE TABLE entry_photo (
    photo_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    photo_id text,
    field_entry_key bigint NOT NULL,
    photo_caption text,
    media_key bigint,
    photo_asset_id text NOT NULL,
    UNIQUE (photo_asset_id)
);

CREATE TABLE media_file (
    media_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    media_ref text NOT NULL,
    media_storage_object text,
    media_mime_type text,
    media_rights_owner text,
    media_license text,
    media_captured_at timestamp,
    media_alt_text text,
    media_upload_status text,
    UNIQUE (media_ref)
);

CREATE TABLE person (
    person_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    person_ref text NOT NULL,
    consent_name text,
    UNIQUE (person_ref)
);

CREATE TABLE media_person (
    media_person_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    photo_key bigint NOT NULL,
    person_key bigint NOT NULL,
    UNIQUE (photo_key, person_key)
);

CREATE TABLE consent_record (
    consent_record_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    consent_record_ref text NOT NULL,
    consent_purpose text,
    consent_channel text,
    consent_policy_version text,
    consent_evidence_file text,
    consent_method text,
    UNIQUE (consent_record_ref)
);

CREATE TABLE entry_consent (
    consent_scope_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    consent_record_key bigint NOT NULL,
    consent_scope_id text NOT NULL,
    person_key bigint NOT NULL,
    photo_key bigint,
    story_version_key bigint,
    consent_given boolean,
    consent_date date,
    consent_participant_age_group text,
    consent_validity text,
    consent_publish_decision text,
    UNIQUE (consent_scope_id)
);

CREATE TABLE sync_record (
    sync_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    sync_ref text NOT NULL,
    field_entry_key bigint NOT NULL,
    sync_local_record_ref text,
    sync_queued_at timestamp,
    sync_completed_at timestamp,
    sync_local_version integer,
    sync_server_version integer,
    UNIQUE (sync_ref)
);

CREATE TABLE sync_attempt (
    sync_attempt_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    sync_key bigint NOT NULL,
    sync_upload_attempt integer NOT NULL,
    sync_attempt_status text,
    sync_upload_error text,
    UNIQUE (sync_key, sync_upload_attempt)
);

CREATE TABLE sync_conflict (
    sync_conflict_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    sync_key bigint NOT NULL,
    sync_conflict_field text NOT NULL,
    sync_resolution text,
    sync_resolved_at timestamp,
    UNIQUE (sync_key, sync_conflict_field)
);

CREATE TABLE workflow_audit (
    workflow_audit_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    workflow_audit_ref text NOT NULL,
    workflow_audit_at timestamp,
    workflow_audit_action text,
    actor_staff_key bigint,
    consent_record_key bigint,
    story_key bigint,
    UNIQUE (workflow_audit_ref)
);

CREATE TABLE ai_run (
    ai_run_key bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    ai_run_ref text NOT NULL,
    inquiry_key bigint,
    story_version_key bigint,
    ai_routing_category text,
    ai_routing_pillar text,
    ai_confidence numeric,
    ai_draft_status text,
    ai_review_status text,
    reviewer_staff_key bigint,
    message_key bigint,
    ai_output_at timestamp,
    UNIQUE (ai_run_ref)
);

ALTER TABLE inquiry_note ADD FOREIGN KEY (inquiry_key) REFERENCES inquiries (inquiry_key);
CREATE INDEX ON inquiry_note (inquiry_key);
ALTER TABLE crm_case ADD FOREIGN KEY (inquiry_key) REFERENCES inquiries (inquiry_key);
CREATE INDEX ON crm_case (inquiry_key);
ALTER TABLE crm_interaction ADD FOREIGN KEY (crm_case_key) REFERENCES crm_case (crm_case_key);
CREATE INDEX ON crm_interaction (crm_case_key);
ALTER TABLE crm_task ADD FOREIGN KEY (crm_case_key) REFERENCES crm_case (crm_case_key);
CREATE INDEX ON crm_task (crm_case_key);
ALTER TABLE crm_task ADD FOREIGN KEY (owner_staff_key) REFERENCES staff_users (staff_key);
CREATE INDEX ON crm_task (owner_staff_key);
ALTER TABLE outbound_email ADD FOREIGN KEY (inquiry_key) REFERENCES inquiries (inquiry_key);
CREATE INDEX ON outbound_email (inquiry_key);
ALTER TABLE opportunity ADD FOREIGN KEY (initiative_key) REFERENCES initiatives (initiative_key);
CREATE INDEX ON opportunity (initiative_key);
ALTER TABLE application ADD FOREIGN KEY (inquiry_key) REFERENCES inquiries (inquiry_key);
CREATE INDEX ON application (inquiry_key);
ALTER TABLE application ADD FOREIGN KEY (opportunity_key) REFERENCES opportunity (opportunity_key);
CREATE INDEX ON application (opportunity_key);
ALTER TABLE application_review ADD FOREIGN KEY (application_key) REFERENCES application (application_key);
CREATE INDEX ON application_review (application_key);
ALTER TABLE application_review ADD FOREIGN KEY (reviewer_staff_key) REFERENCES staff_users (staff_key);
CREATE INDEX ON application_review (reviewer_staff_key);
ALTER TABLE university_project ADD FOREIGN KEY (application_key) REFERENCES application (application_key);
CREATE INDEX ON university_project (application_key);
ALTER TABLE project_milestone ADD FOREIGN KEY (university_project_key) REFERENCES university_project (university_project_key);
CREATE INDEX ON project_milestone (university_project_key);
ALTER TABLE project_report ADD FOREIGN KEY (university_project_key) REFERENCES university_project (university_project_key);
CREATE INDEX ON project_report (university_project_key);
ALTER TABLE entry_document ADD FOREIGN KEY (field_entry_key) REFERENCES field_entries (field_entry_key);
CREATE INDEX ON entry_document (field_entry_key);
ALTER TABLE entry_document ADD FOREIGN KEY (accountability_document_key) REFERENCES accountability_document (accountability_document_key);
CREATE INDEX ON entry_document (accountability_document_key);
ALTER TABLE metric_observation ADD FOREIGN KEY (field_entry_key) REFERENCES field_entries (field_entry_key);
CREATE INDEX ON metric_observation (field_entry_key);
ALTER TABLE metric_observation ADD FOREIGN KEY (metric_key) REFERENCES metric_definition (metric_key);
CREATE INDEX ON metric_observation (metric_key);
ALTER TABLE story ADD FOREIGN KEY (field_entry_key) REFERENCES field_entries (field_entry_key);
CREATE INDEX ON story (field_entry_key);
ALTER TABLE story_version ADD FOREIGN KEY (story_key) REFERENCES story (story_key);
CREATE INDEX ON story_version (story_key);
ALTER TABLE story_media ADD FOREIGN KEY (story_version_key) REFERENCES story_version (story_version_key);
CREATE INDEX ON story_media (story_version_key);
ALTER TABLE story_media ADD FOREIGN KEY (photo_key) REFERENCES entry_photo (photo_key);
CREATE INDEX ON story_media (photo_key);
ALTER TABLE entry_photo ADD FOREIGN KEY (field_entry_key) REFERENCES field_entries (field_entry_key);
CREATE INDEX ON entry_photo (field_entry_key);
ALTER TABLE entry_photo ADD FOREIGN KEY (media_key) REFERENCES media_file (media_key);
CREATE INDEX ON entry_photo (media_key);
ALTER TABLE media_person ADD FOREIGN KEY (photo_key) REFERENCES entry_photo (photo_key);
CREATE INDEX ON media_person (photo_key);
ALTER TABLE media_person ADD FOREIGN KEY (person_key) REFERENCES person (person_key);
CREATE INDEX ON media_person (person_key);
ALTER TABLE entry_consent ADD FOREIGN KEY (consent_record_key) REFERENCES consent_record (consent_record_key);
CREATE INDEX ON entry_consent (consent_record_key);
ALTER TABLE entry_consent ADD FOREIGN KEY (person_key) REFERENCES person (person_key);
CREATE INDEX ON entry_consent (person_key);
ALTER TABLE entry_consent ADD FOREIGN KEY (photo_key) REFERENCES entry_photo (photo_key);
CREATE INDEX ON entry_consent (photo_key);
ALTER TABLE entry_consent ADD FOREIGN KEY (story_version_key) REFERENCES story_version (story_version_key);
CREATE INDEX ON entry_consent (story_version_key);
ALTER TABLE sync_record ADD FOREIGN KEY (field_entry_key) REFERENCES field_entries (field_entry_key);
CREATE INDEX ON sync_record (field_entry_key);
ALTER TABLE sync_attempt ADD FOREIGN KEY (sync_key) REFERENCES sync_record (sync_key);
CREATE INDEX ON sync_attempt (sync_key);
ALTER TABLE sync_conflict ADD FOREIGN KEY (sync_key) REFERENCES sync_record (sync_key);
CREATE INDEX ON sync_conflict (sync_key);
ALTER TABLE workflow_audit ADD FOREIGN KEY (actor_staff_key) REFERENCES staff_users (staff_key);
CREATE INDEX ON workflow_audit (actor_staff_key);
ALTER TABLE workflow_audit ADD FOREIGN KEY (consent_record_key) REFERENCES consent_record (consent_record_key);
CREATE INDEX ON workflow_audit (consent_record_key);
ALTER TABLE workflow_audit ADD FOREIGN KEY (story_key) REFERENCES story (story_key);
CREATE INDEX ON workflow_audit (story_key);
ALTER TABLE ai_run ADD FOREIGN KEY (inquiry_key) REFERENCES inquiries (inquiry_key);
CREATE INDEX ON ai_run (inquiry_key);
ALTER TABLE ai_run ADD FOREIGN KEY (story_version_key) REFERENCES story_version (story_version_key);
CREATE INDEX ON ai_run (story_version_key);
ALTER TABLE ai_run ADD FOREIGN KEY (reviewer_staff_key) REFERENCES staff_users (staff_key);
CREATE INDEX ON ai_run (reviewer_staff_key);
ALTER TABLE ai_run ADD FOREIGN KEY (message_key) REFERENCES outbound_email (message_key);
CREATE INDEX ON ai_run (message_key);
RESET lock_timeout;

    SET LOCAL lock_timeout = '2s';
    CREATE TABLE donor_updates (
      id uuid PRIMARY KEY,
      title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
      body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
      pillar_id text REFERENCES pillars(id),
      period_start date NOT NULL, period_end date NOT NULL CHECK (period_end >= period_start),
      status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
      version integer NOT NULL DEFAULT 1,
      created_by uuid NOT NULL REFERENCES staff_users(id), updated_by uuid REFERENCES staff_users(id),
      approved_by uuid REFERENCES staff_users(id), approved_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((status = 'approved') = (approved_at IS NOT NULL))
    );
    CREATE INDEX donor_updates_created_idx ON donor_updates (created_at DESC);
    -- The approved field entries each update was drafted from (its supporting records).
    CREATE TABLE donor_update_sources (
      donor_update_id uuid NOT NULL REFERENCES donor_updates(id) ON DELETE CASCADE,
      field_entry_id uuid NOT NULL REFERENCES field_entries(id),
      PRIMARY KEY (donor_update_id, field_entry_id)
    );

    ALTER TABLE opportunity
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN title text CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 140),
      ADD COLUMN summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 2000),
      ADD COLUMN skills text NOT NULL DEFAULT '' CHECK (char_length(skills) <= 300),
      ADD COLUMN board_status text NOT NULL DEFAULT 'draft' CHECK (board_status IN ('draft','open','closed')),
      ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE application
      ADD COLUMN id uuid UNIQUE;
    ALTER TABLE application ADD CONSTRAINT application_status_check
      CHECK (application_status IS NULL OR application_status IN ('submitted','reviewing','accepted','declined','withdrawn'));
    ALTER TABLE application_review
      ADD COLUMN score_fit smallint CHECK (score_fit BETWEEN 1 AND 5),
      ADD COLUMN score_feasibility smallint CHECK (score_feasibility BETWEEN 1 AND 5),
      ADD COLUMN score_impact smallint CHECK (score_impact BETWEEN 1 AND 5),
      ADD COLUMN score_team smallint CHECK (score_team BETWEEN 1 AND 5),
      ADD COLUMN review_note text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 2000),
      ADD COLUMN reviewed_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE university_project
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN started_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE project_milestone
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN funding_cents bigint CHECK (funding_cents IS NULL OR funding_cents >= 0),
      ADD COLUMN completed_at timestamptz;
    ALTER TABLE project_milestone ADD CONSTRAINT project_milestone_status_check
      CHECK (university_milestone_status IS NULL OR university_milestone_status IN ('planned','funded','done'));
    ALTER TABLE project_report
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN submitted_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE project_report ADD CONSTRAINT project_report_status_check
      CHECK (university_report_status IS NULL OR university_report_status IN ('received','accepted','needs_changes'));

    ALTER TABLE staff_users ADD COLUMN deleted_at timestamptz,
      ADD CONSTRAINT staff_users_deleted_inactive CHECK (deleted_at IS NULL OR NOT active);
  INSERT INTO staff_roles(slug,name,permissions) VALUES ('manager','Manager','{"crm.view":true,"crm.create":true,"crm.edit":true,"crm.contact":true,"crm.archive":true,"crm.all":true,"crm.assign":true,"donors.view":true,"donations.view":true,"field.view":true,"field.submit":true,"field.all":true,"field.review":true,"field.consent":true,"field.conflicts":true,"pitches.view":true,"pitches.edit":true,"content.view":true,"content.edit":true,"content.publish":true,"roadmap.view":true}') ON CONFLICT(slug) DO NOTHING;
    ALTER TABLE contacts ADD COLUMN auto_email_enabled boolean NOT NULL DEFAULT true,
      ADD COLUMN auto_sms_enabled boolean NOT NULL DEFAULT true,
      ADD COLUMN sms_consent_at timestamptz, ADD COLUMN sms_consent_phone text,
      ADD COLUMN sms_opted_out_at timestamptz;
    ALTER TABLE inquiries ADD COLUMN sender_phone text, ADD COLUMN sms_opted_in_at timestamptz;
    CREATE TABLE customer_message_settings (
      id smallint PRIMARY KEY CHECK(id=1), version integer NOT NULL DEFAULT 1 CHECK(version>0),
      email_enabled boolean NOT NULL DEFAULT false, sms_enabled boolean NOT NULL DEFAULT false,
      on_inquiry boolean NOT NULL DEFAULT true, on_donation boolean NOT NULL DEFAULT true,
      from_name text NOT NULL DEFAULT 'SRCA', from_email text NOT NULL DEFAULT '', reply_to text NOT NULL DEFAULT '',
      resend_key_encrypted text, email_sender_verified boolean NOT NULL DEFAULT false,
      twilio_account_sid text NOT NULL DEFAULT '', twilio_auth_encrypted text,
      twilio_service_sid text NOT NULL DEFAULT '', sms_optout_ready boolean NOT NULL DEFAULT false,
      email_daily_limit integer NOT NULL DEFAULT 100 CHECK(email_daily_limit BETWEEN 1 AND 1000),
      sms_daily_limit integer NOT NULL DEFAULT 10 CHECK(sms_daily_limit BETWEEN 1 AND 100),
      updated_by uuid REFERENCES staff_users(id), updated_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO customer_message_settings(id) VALUES(1);
    CREATE TABLE customer_message_outbox (
      id uuid PRIMARY KEY, contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      event_key text NOT NULL UNIQUE, kind text NOT NULL CHECK(kind IN ('inquiry','donation')),
      entity_id uuid NOT NULL, channel text NOT NULL CHECK(channel IN ('email','sms')),
      status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','accepted','delivered','failed','unknown','skipped')),
      attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(), processing_at timestamptz,
      payload_encrypted text, provider_id text, last_error text, accepted_at timestamptz
    );
    CREATE INDEX customer_message_due_idx ON customer_message_outbox(status,next_attempt_at);
    CREATE INDEX customer_message_contact_idx ON customer_message_outbox(contact_id,created_at);
    CREATE INDEX customer_message_provider_idx ON customer_message_outbox(provider_id);
    CREATE TABLE message_suppressions (
      phone_hash text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE customer_message_callbacks (
      message_sid text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now()
    );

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

  ALTER TABLE customer_message_settings ADD COLUMN on_staff_inquiry boolean NOT NULL DEFAULT false,
    ADD COLUMN on_staff_assignment boolean NOT NULL DEFAULT false;
  ALTER TABLE customer_message_outbox DROP CONSTRAINT customer_message_outbox_kind_check;
  ALTER TABLE customer_message_outbox ADD CONSTRAINT customer_message_outbox_kind_check CHECK(kind IN ('inquiry','donation','staff_inquiry','staff_assignment'));
  ALTER TABLE customer_message_outbox ADD COLUMN staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL;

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

  UPDATE initiatives SET summary = 'Example project showing how approved school-support results appear on the site.'
    WHERE id='10000000-0000-4000-8000-000000000001' AND slug='example-learning-project' AND summary LIKE '%Replace with client-approved content%';
  UPDATE initiatives SET summary = 'Example project showing how approved water and shelter visits appear on the site.'
    WHERE id='10000000-0000-4000-8000-000000000002' AND slug='example-water-project' AND summary LIKE '%Replace with client-approved content%';
  UPDATE initiatives SET summary = 'Example business showing how approved employment and revenue reports appear on the site.'
    WHERE id='10000000-0000-4000-8000-000000000003' AND slug='example-community-business' AND summary LIKE '%Replace with client-approved content%';

  CREATE TABLE recurring_gifts (
    stripe_subscription_id text PRIMARY KEY CHECK (stripe_subscription_id ~ '^sub_[A-Za-z0-9]+$'),
    contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    currency text NOT NULL DEFAULT 'usd' CHECK (currency ~ '^[a-z]{3}$'),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','past_due','canceled')),
    livemode boolean NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    last_paid_at timestamptz,
    canceled_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX recurring_gifts_contact_idx ON recurring_gifts (contact_id);
  ALTER TABLE donations DROP CONSTRAINT donations_stripe_session_id_check;
  ALTER TABLE donations ADD CONSTRAINT donations_stripe_session_id_check CHECK (stripe_session_id ~ '^cs_(test|live)_[A-Za-z0-9]+$' OR stripe_session_id ~ '^in_[A-Za-z0-9]+$');
  INSERT INTO recurring_gifts (stripe_subscription_id, contact_id, amount_cents, currency, livemode, started_at, last_paid_at)
    SELECT DISTINCT ON (stripe_reference) stripe_reference, contact_id, amount_cents, currency, livemode, received_at, received_at
    FROM donations WHERE frequency = 'monthly' AND stripe_reference ~ '^sub_[A-Za-z0-9]+$'
    ORDER BY stripe_reference, received_at
    ON CONFLICT DO NOTHING;

  UPDATE initiatives SET summary = 'Example business showing how approved employment and revenue reports appear on the site.'
    WHERE id = '10000000-0000-4000-8000-000000000003' AND slug = 'example-community-business' AND summary LIKE 'Sample business for testing%';
  UPDATE initiatives SET summary = 'Example project showing how approved school-support results appear on the site.'
    WHERE id = '10000000-0000-4000-8000-000000000001' AND slug = 'example-learning-project' AND summary LIKE 'Sample project for testing%';
  UPDATE initiatives SET summary = 'Example project showing how approved water and shelter visits appear on the site.'
    WHERE id = '10000000-0000-4000-8000-000000000002' AND slug = 'example-water-project' AND summary LIKE 'Sample project for testing%';

  INSERT INTO initiatives (id, slug, name, kind, pillar_id, summary, locality, public_latitude, public_longitude, is_demo, active) VALUES
  ('10000000-0000-4000-8000-000000000101', 'example-solar-charging-kiosk', 'Example solar charging kiosk', 'business', 'job-creation', 'Example of a village solar kiosk: phone charging, power bank and lantern rentals, and lanterns paid in weekly installments. Two local jobs.', 'Auki, Malaita', -8.768, 160.703, true, true),
  ('10000000-0000-4000-8000-000000000102', 'example-ice-for-fishers', 'Example ice and cold box for fishers', 'business', 'job-creation', 'Example of a solar freezer at the wharf that makes ice and rents cold boxes so fishers can sell their catch fresh.', 'Gizo, Western Province', -8.103, 156.842, true, true),
  ('10000000-0000-4000-8000-000000000103', 'example-uniform-sewing-group', 'Example school uniform sewing group', 'business', 'job-creation', 'Example of mothers sewing school uniforms for nearby primary schools, paid in term installments.', 'Tenaru, Guadalcanal', -9.411, 160.096, true, true),
  ('10000000-0000-4000-8000-000000000104', 'example-rainwater-tanks', 'Example rainwater tank installs', 'project', 'basic-needs', 'Example of fitting gutters, rainwater tanks and simple filters for households that now carry or buy water.', 'White River, Honiara', -9.418, 159.917, true, true),
  ('10000000-0000-4000-8000-000000000105', 'example-seedling-nursery', 'Example vegetable seedling nursery', 'business', 'job-creation', 'Example of a small nursery raising vegetable and fruit-tree seedlings for families and school gardens.', 'Kirakira, Makira', -10.455, 161.92, true, true),
  ('10000000-0000-4000-8000-000000000106', 'example-school-fees-buala', 'Example school-fee support', 'project', 'education', 'Example of paying school fees and supplies so children in Isabel can stay in school through Form 7.', 'Buala, Isabel', -8.145, 159.592, true, true),
  ('10000000-0000-4000-8000-000000000107', 'example-wash-station-lata', 'Example W.A.S.H. stations', 'project', 'basic-needs', 'Example of a water tank, toilet, shower and sink built at a member''s home for safe water and sanitation.', 'Lata, Temotu', -10.725, 165.831, true, true)
  ON CONFLICT DO NOTHING;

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

  DO $$ DECLARE r record; patched jsonb; next_id uuid; next_number integer; BEGIN
    FOR r IN SELECT i.id AS item, i.kind, i.key, i.initiative_id, v.* FROM content_items i
      JOIN content_revisions v ON v.id=i.published_revision_id
      WHERE (i.kind='page' AND i.key IN ('sponsorships','copy-cookies','copy-privacy'))
         OR (i.kind='business' AND i.initiative_id='10000000-0000-4000-8000-000000000003')
    LOOP
      SELECT jsonb_object_agg(key, CASE
        WHEN r.key='sponsorships' AND key='option1_title' AND value#>>'{}'='Funds a business' THEN to_jsonb('Repairs for a family home'::text)
        WHEN r.kind='business' AND key='summary' AND value#>>'{}' LIKE 'Sample business for testing%' THEN to_jsonb('Example business showing how approved employment and revenue reports appear on the site.'::text)
        WHEN r.key='copy-privacy' AND value#>>'{}'='The site uses one essential cookie to keep forms secure and staff signed in, and no advertising or tracking cookies. See the' THEN to_jsonb('The site uses an essential session cookie for secure forms and staff sign-in, and an optional 30-day cookie when staff choose to remember a personal phone for field work. There are no advertising or tracking cookies. See the'::text)
        ELSE value END) INTO patched FROM jsonb_each(r.fields);
      IF patched IS DISTINCT FROM r.fields THEN
        next_id := gen_random_uuid(); SELECT coalesce(max(number),0)+1 INTO next_number FROM content_revisions WHERE item_id=r.item;
        UPDATE content_revisions SET state='retired' WHERE id=r.id;
        INSERT INTO content_revisions(id,item_id,number,fields,state,change_note,created_by,published_by,published_at)
          VALUES(next_id,r.item,next_number,patched,'published','Correct known starter or cookie wording; preserve prior revision.',r.created_by,r.published_by,now());
        UPDATE content_items SET published_revision_id=next_id,version=version+1,updated_at=now() WHERE id=r.item;
      END IF;
    END LOOP;
  END $$;
  CREATE TABLE field_entry_history (
    id uuid PRIMARY KEY, entry_id uuid NOT NULL REFERENCES field_entries(id) ON DELETE CASCADE,
    version integer NOT NULL, changed_by uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(entry_id,version)
  );

  CREATE TABLE readiness_reviews (
    topic text PRIMARY KEY CHECK(topic IN ('policies','ownership','recovery','handoff')),
    evidence text NOT NULL DEFAULT '', confirmed boolean NOT NULL DEFAULT false,
    policy_version text, reviewed_by uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    reviewed_at timestamptz NOT NULL DEFAULT now()
  );

  ALTER TABLE contacts ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
  ALTER TABLE field_entries ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
  ALTER TABLE entry_assets ADD COLUMN demo_placeholder boolean NOT NULL DEFAULT false;
  ALTER TABLE donations ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
  ALTER TABLE staff_users ADD COLUMN purged_at timestamptz;
  CREATE TABLE contact_responses (
    id uuid PRIMARY KEY, contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    inquiry_id uuid REFERENCES inquiries(id) ON DELETE SET NULL,
    staff_id uuid REFERENCES staff_users(id), channel text NOT NULL CHECK(channel IN ('email','sms','phone','other')),
    summary text NOT NULL DEFAULT '', occurred_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX contact_responses_contact_idx ON contact_responses(contact_id, occurred_at DESC);
  INSERT INTO contact_responses(id,contact_id,inquiry_id,channel,summary,occurred_at)
    SELECT id,contact_id,id,'other','Historical staff response; channel was not recorded.',staff_responded_at
    FROM inquiries WHERE staff_responded_at IS NOT NULL;

    ALTER TABLE staff_users ADD COLUMN login_name text UNIQUE;
    ALTER TABLE staff_users ADD COLUMN test_login_until timestamptz;
    ALTER TABLE staff_users ADD CONSTRAINT staff_test_login_shape CHECK (
      (login_name IS NULL AND test_login_until IS NULL) OR
      (login_name = 'test' AND test_login_until IS NOT NULL)
    );

INSERT INTO initiatives (id,slug,name,pillar_id,kind,locality,public_latitude,public_longitude,summary) VALUES ('10000000-0000-4000-8000-000000000001','example-learning-project','Example learning project','education','project','Honiara','-9.43','159.95','Example project showing how approved school-support results appear on the site.') ON CONFLICT(id) DO NOTHING;
INSERT INTO initiatives (id,slug,name,pillar_id,kind,locality,public_latitude,public_longitude,summary) VALUES ('10000000-0000-4000-8000-000000000002','example-water-project','Example water project','basic-needs','project','Guadalcanal','-9.5','160.1','Example project showing how approved water and shelter visits appear on the site.') ON CONFLICT(id) DO NOTHING;
INSERT INTO initiatives (id,slug,name,pillar_id,kind,locality,public_latitude,public_longitude,summary) VALUES ('10000000-0000-4000-8000-000000000003','example-community-business','Example community business','job-creation','business','Honiara','-9.43','159.96','Example business showing how approved employment and revenue reports appear on the site.') ON CONFLICT(id) DO NOTHING;
COMMIT;
