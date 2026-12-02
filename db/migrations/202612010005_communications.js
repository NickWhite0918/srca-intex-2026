exports.up = async function up(db) {
  await db.raw(`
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
  `);
  await seedTemplates(db);
};
async function seedTemplates(db) {
  const subjects = {
    donor: 'Thank you for your interest in supporting SRCA', funder: 'Exploring a funding partnership with SRCA',
    university: 'Your university project with SRCA', business: 'Working together with SRCA',
    volunteer: 'Thank you for offering to volunteer', other: 'Thank you for contacting SRCA', donation: 'Thank you for your gift to SRCA',
  };
  const messages = {
    donor: 'Thank you for your interest in supporting our work. What impact area matters most to you, and when would be a good time to talk?',
    funder: 'Thank you for considering a funding partnership. Could you share your priorities, funding criteria and timeline?',
    university: 'We would love to learn about your program, project goals and academic timeline. When could we discuss a suitable project?',
    business: 'Thank you for reaching out about a business partnership. Could you share what your organization does and how you would like to work together?',
    volunteer: 'Thank you for offering your time and skills. What would you like to help with, and when are you available?',
    other: 'Thank you for getting in touch. We have received your inquiry and would like to learn more about how we can help.',
    donation: 'Thank you for your gift and for supporting our community work. We appreciate your generosity. Please let us know if you have any questions.',
  };
  const quote = s => "'" + s.replaceAll("'", "''") + "'";
  for (const [type, subject] of Object.entries(subjects)) {
    const email = `Hello {name},\n\n${messages[type]}\n\nKind regards,\n{owner_name}\n{signature}`;
    const sms = `Hello {name}, ${messages[type]} — {owner_name}, SRCA`;
    await db.raw(`INSERT INTO message_templates(type,subject,email_body,sms_body) VALUES (${[type, subject, email, sms].map(quote).join(',')});`);
  }
}
exports.seedTemplates = seedTemplates;
exports.down = async function down(db) {
  await db.raw('DROP TABLE notification_outbox, message_templates, communication_settings; ALTER TABLE contacts DROP COLUMN email_drafts_enabled, DROP COLUMN sms_drafts_enabled;');
};
