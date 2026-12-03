exports.up = async db => {
  const permissions = Object.fromEntries(['crm.view','crm.create','crm.edit','crm.contact','crm.archive','crm.all','crm.assign','donors.view','donations.view','field.view','field.submit','field.all','field.review','field.consent','field.conflicts','pitches.view','pitches.edit','content.view','content.edit','content.publish','roadmap.view'].map(key => [key, true]));
  // New, unassigned choice only. Never rewrite existing roles, overrides or assignments.
  await db.raw("INSERT INTO staff_roles(slug,name,permissions) VALUES ('manager','Manager','"+JSON.stringify(permissions)+"') ON CONFLICT(slug) DO NOTHING;");
  await db.raw(`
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
  `);
};
exports.down = async () => { throw Error('Retain additive role/message history during application rollback.'); };
