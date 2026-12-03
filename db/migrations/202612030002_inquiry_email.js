// Inquiry acknowledgements and assigned-staff email notices (src/email-outbox.js, docs/EMAIL.md).
// Email stays OFF until an admin turns it on, which is only possible once the server has a verified sender.
// Additive only.
exports.up = async db => {
  await db.raw(`
    SET LOCAL lock_timeout = '2s';
    CREATE TABLE email_settings (
      id integer PRIMARY KEY CHECK (id = 1), version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      enabled boolean NOT NULL DEFAULT false,
      acknowledgements_enabled boolean NOT NULL DEFAULT true,
      staff_notices_enabled boolean NOT NULL DEFAULT true,
      reply_to text CHECK (reply_to IS NULL OR char_length(reply_to) <= 254),
      ack_subject text NOT NULL DEFAULT 'We received your message' CHECK (char_length(ack_subject) BETWEEN 1 AND 150),
      ack_body text NOT NULL DEFAULT 'Hello {name},

Thank you for contacting Solomon Rise & Care Association. We received your message and {team} will reply as soon as possible.

Your reference is {reference}. If you write to us again about this, please include it.

{signature}' CHECK (char_length(ack_body) BETWEEN 1 AND 3000),
      updated_by uuid REFERENCES staff_users(id), updated_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO email_settings(id) VALUES (1);
    -- One row per email. The body is cleared after a successful send so the database keeps only what is needed.
    CREATE TABLE email_outbox (
      id uuid PRIMARY KEY, event_key text NOT NULL UNIQUE,
      kind text NOT NULL CHECK (kind IN ('acknowledgement','staff_inquiry','staff_assignment','test')),
      contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
      staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
      recipient text NOT NULL CHECK (char_length(recipient) BETWEEN 3 AND 254),
      subject text NOT NULL, body text,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
      attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      provider_message_id text, last_error text,
      created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz
    );
    CREATE INDEX email_outbox_due_idx ON email_outbox (next_attempt_at) WHERE status = 'pending';
    CREATE INDEX email_outbox_created_idx ON email_outbox (created_at DESC);
  `);
};
exports.down = async db => { await db.raw('DROP TABLE email_outbox; DROP TABLE email_settings;'); };
