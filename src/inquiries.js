const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const { enqueue } = require('./communications');
const customerMessages = require('./customer-messages');
const { PRIVACY_NOTICE_VERSION, PUBLICATION_CONSENT_VERSION } = require('./privacy');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const optionalChoices = (value, choices, label) =>
  !value || (Array.isArray(value) && !value.length) ? [] : v.list(value, choices, label);
// Field-by-field check of a public inquiry, so the form can show every problem next to its field.
// The same rules guard both form feedback and the transactional write.
function readInquiry(body) {
  const errors = {},
    fields = {};
  const check = (field, rule, message) => {
    try {
      fields[field] = rule();
    } catch (error) {
      errors[field] = message || error.message;
    }
  };
  const type = body.type || 'other';
  check(
    'type',
    () => v.choice(body.type || 'other', v.types, 'inquiry type'),
    'Choose what best describes you.',
  );
  check('name', () => v.text(body.name, 'name', 120), 'Enter your name (up to 120 characters).');
  check('email', () => {
    const email = v.text(body.email, 'email', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Enter a valid email address.');
    return email;
  });
  check('country', () => v.text(body.country || '', 'country', 100, false), 'Enter your country or state.');
  check(
    'message',
    () => v.text(body.message, 'message', 4000),
    'Tell us a little about how you’d like to help (up to 4,000 characters).',
  );
  check(
    'pillars',
    () => optionalChoices(body.pillars, v.pillars, 'focus area'),
    'Choose at least one focus area.',
  );
  check(
    'support_types',
    () => optionalChoices(body.support_types, v.supportTypes, 'type of support'),
    'Choose at least one way to help.',
  );
  check('consent', () => {
    if (body.consent !== 'yes') throw fail('Please agree so we can store your details and reply.');
  });
  check('phone', () => {
    const phone = v.text(body.phone || '', 'phone', 60, false);
    if (body.sms_opt_in === 'yes' && !customerMessages.phone(phone))
      throw fail('For texts, include a valid phone number starting with + and your country code.');
    return phone;
  });
  check('organization', () => v.text(body.organization || '', 'organization', 150, false));
  check('organization_role', () => v.text(body.organization_role || '', 'role', 150, false));
  check(
    'university_program',
    () => v.text(body.university_program || '', 'university and program', 200, type === 'university'),
    'Enter your university and program.',
  );
  check(
    'giving_range',
    () => v.text(body.giving_range || '', 'giving range', 80, ['donor', 'funder'].includes(type)),
    'Choose a giving range, or “Prefer to discuss”.',
  );
  check('source_page', () => {
    const source = v.text(body.source_page || '/contact', 'source page', 200);
    if (!source.startsWith('/') || source.startsWith('//')) throw fail('Invalid source page.');
    return source;
  });
  return { errors, fields };
}
const inquiryErrors = (body) => readInquiry(body).errors;

async function submitInquiry(db, body) {
  if (body.website) return { accepted: true }; // Honeypot: never create a CRM record for a filled hidden field.
  const { errors, fields } = readInquiry(body);
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0]);
  const {
    email,
    type,
    name,
    country,
    message,
    pillars,
    support_types: support,
    organization,
    university_program: program,
    giving_range: giving,
    source_page: source,
  } = fields;
  const smsPhone = customerMessages.phone(fields.phone);
  return db.transaction(async (tx) => {
    const previousContact = await tx('contacts').where({ email }).select('id').first();
    let [contact] = await tx('contacts')
      .insert({
        id: randomUUID(),
        email,
        display_name: name,
        country,
        type,
        phone: fields.phone,
        organization,
        organization_role: fields.organization_role,
      })
      .onConflict('email')
      .merge(['email'])
      .returning('*');
    // The no-op email upsert locks the matched row, including against concurrent deletion.
    // Active repeats preserve staff ownership, stage and profile; archived matches reopen below.
    const wasArchived = Boolean(contact.archived_at);
    const [updated] = await tx('contacts')
      .where({ id: contact.id })
      .update({
        version: tx.raw('version + 1'),
        updated_at: tx.fn.now(),
        ...(wasArchived ? { archived_at: null, archived_by: null, status: 'New' } : {}),
        ...(body.sms_opt_in === 'yes' ? { sms_consent_at: tx.fn.now(), sms_consent_phone: smsPhone } : {}),
      })
      .returning('*');
    if (wasArchived)
      await audit(tx, null, 'crm.reopened-by-inquiry', 'contact', contact.id, {
        from: contact.status,
        to: 'New',
      });
    contact = updated;
    const id = randomUUID();
    const newsletterOptIn = body.newsletter_opt_in === 'yes';
    await tx('inquiries').insert({
      id,
      contact_id: contact.id,
      inquiry_type: type,
      message,
      giving_range: giving || null,
      university_program: program || null,
      source_page: source,
      newsletter_opt_in: newsletterOptIn,
      newsletter_opted_in_at: newsletterOptIn ? new Date() : null,
      privacy_notice_version: PRIVACY_NOTICE_VERSION,
      consented_at: new Date(),
      sender_name: name,
      sender_email: email,
      sender_phone: smsPhone || null,
      sms_opted_in_at: body.sms_opt_in === 'yes' ? new Date() : null,
      sender_snapshot_source: 'submitted',
    });
    if (pillars.length)
      await tx('inquiry_pillars').insert(pillars.map((pillar_id) => ({ inquiry_id: id, pillar_id })));
    if (support.length)
      await tx('inquiry_support_types').insert(
        support.map((support_type) => ({ inquiry_id: id, support_type })),
      );
    // AI triage suggestion for staff (src/triage.js); a problem here never loses the inquiry.
    await require('./triage').record(tx, {
      inquiryId: id,
      contact,
      type,
      message,
      pillars,
      support,
      organization,
      giving,
      organizationRole: fields.organization_role,
      program,
    });
    await audit(tx, null, 'inquiry.created', 'inquiry', id);
    if (!previousContact) await enqueue(tx, 'lead', contact.id, contact.id);
    await enqueue(tx, 'inquiry', id, contact.id);
    await customerMessages.enqueue(tx, 'inquiry', id, contact.id);
    await customerMessages.enqueueStaff(tx, 'staff_inquiry', id, contact.id, contact.owner_id, null);
    return { accepted: true, id };
  });
}

module.exports = { readInquiry, inquiryErrors, submitInquiry };
