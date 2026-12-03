// Inquiry acknowledgements and assigned-staff notices (Trello: "Send inquiry auto-replies and staff notifications").
// - Emails are queued in the SAME transaction as the inquiry or assignment, then sent by a background worker,
//   so a provider outage can never lose or block an inquiry. Every email has a log row with its status.
// - Failures retry with backoff up to 5 attempts; an admin can retry a failed email. Delivery is at least once.
// - Staff notices contain only the lead type and a sign-in link, never the person's details or message,
//   matching the Slack alert rule (docs/COMMUNICATIONS.md).
// - Nothing written by AI is ever sent automatically: AI reply drafts stay on the contact page for staff review.
// - Email is OFF until an admin turns it on, and can only be turned on when the server has a verified sender.
const crypto = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const TYPE_LABELS = { donor: 'donor', funder: 'funder', university: 'university', business: 'business', volunteer: 'volunteer', other: 'general' };
const MAX_ATTEMPTS = 5;

// The settings row is created by the migration; recreate the default (email off) if it is ever missing.
const settings = async db => { await db('email_settings').insert({ id: 1 }).onConflict('id').ignore(); return db('email_settings').where({ id: 1 }).first(); };
const reference = inquiryId => 'SRCA-' + inquiryId.replace(/-/g, '').slice(0, 8).toUpperCase();
const fill = (text, values) => text.replace(/\{(name|reference|team|signature)\}/g, (_, key) => values[key] ?? '');

async function queue(tx, row, on) {
  // When email is off the row is still logged as skipped (without a body), so the log shows what was not sent.
  await tx('email_outbox').insert({ id: crypto.randomUUID(), ...row, ...(on ? {} : { status: 'skipped', body: null, last_error: 'Email sending was off.' }) }).onConflict('event_key').ignore();
}
// Called inside submitInquiry's transaction.
async function onInquiry(tx, { inquiryId, contact, name, email, type, teamName }) {
  const s = await tx('email_settings').where({ id: 1 }).first();
  if (!s) return;
  const signature = (await tx('communication_settings').where({ id: 1 }).first())?.signature || 'Solomon Rise & Care Association';
  if (s.acknowledgements_enabled && email && EMAIL.test(email)) {
    await queue(tx, { event_key: `acknowledgement:${inquiryId}`, kind: 'acknowledgement', contact_id: contact.id, recipient: email,
      subject: fill(s.ack_subject, { name, reference: reference(inquiryId) }).replace(/[\r\n]+/g, ' ').slice(0, 150),
      body: fill(s.ack_body, { name, reference: reference(inquiryId), team: teamName || 'our team', signature }) }, s.enabled);
  }
  if (s.staff_notices_enabled && contact.owner_id) await staffNotice(tx, s, { kind: 'staff_inquiry', key: `staff_inquiry:${inquiryId}`, contact, ownerId: contact.owner_id, type });
}
// Called inside saveContact's transaction when a lead gets a new owner. Assigning yourself sends nothing.
async function onAssignment(tx, { contact, ownerId, actorId, version }) {
  if (!ownerId || ownerId === actorId) return;
  const s = await tx('email_settings').where({ id: 1 }).first();
  if (!s || !s.staff_notices_enabled) return;
  await staffNotice(tx, s, { kind: 'staff_assignment', key: `staff_assignment:${contact.id}:${version}`, contact, ownerId, type: contact.type });
}
async function staffNotice(tx, s, { kind, key, contact, ownerId, type }) {
  const owner = await tx('staff_users').where({ id: ownerId, active: true }).select('id', 'email', 'display_name').first();
  if (!owner || !EMAIL.test(owner.email || '')) return;
  const what = kind === 'staff_assignment' ? `A ${TYPE_LABELS[type] || 'new'} lead was assigned to you` : `A new ${TYPE_LABELS[type] || ''} inquiry arrived from a lead assigned to you`.replace('  ', ' ');
  await queue(tx, { event_key: key, kind, contact_id: contact.id, staff_id: owner.id, recipient: owner.email, subject: `${what} (SRCA)`,
    body: `Hello ${owner.display_name},\n\n${what}. Sign in to the staff workspace to read it and reply:\n{origin}/admin/contacts/${contact.id}\n\nThis email does not include the person's details. Please reply to them from your own email after reviewing the lead.` }, s.enabled);
}

// Background delivery. One row per call, locked so several servers never send the same email twice at once.
async function deliverOne(db, mailer) {
  return db.transaction(async tx => {
    const s = await tx('email_settings').where({ id: 1 }).first();
    if (!s || !s.enabled || !mailer.enabled) return false;
    const row = await tx('email_outbox').where({ status: 'pending' }).where('next_attempt_at', '<=', tx.fn.now()).orderBy('created_at').forUpdate().skipLocked().first();
    if (!row) return false;
    if (row.contact_id && row.kind !== 'test') {
      const contact = await tx('contacts').where({ id: row.contact_id }).select('archived_at').first();
      if (!contact || contact.archived_at) { await tx('email_outbox').where({ id: row.id }).update({ status: 'skipped', body: null, last_error: 'The lead was archived or deleted before sending.' }); return true; }
    }
    const attempts = row.attempts + 1;
    try {
      // Staff links are completed here from the server's public address ({origin}).
      const messageId = await mailer.send({ to: row.recipient, subject: row.subject, text: String(row.body).replaceAll('{origin}', mailer.origin || ''), replyTo: s.reply_to || undefined });
      await tx('email_outbox').where({ id: row.id }).update({ status: 'sent', attempts, sent_at: tx.fn.now(), provider_message_id: messageId, body: null, last_error: null });
    } catch (error) {
      const failed = error.permanent || attempts >= MAX_ATTEMPTS;
      await tx('email_outbox').where({ id: row.id }).update({ attempts, status: failed ? 'failed' : 'pending', last_error: String(error.message).slice(0, 300),
        next_attempt_at: new Date(Date.now() + Math.min(3600000, 30000 * 2 ** attempts)) });
    }
    return true;
  });
}
function startWorker(db, mailer) {
  let active = null;
  const tick = () => {
    if (active) return;
    active = (async () => { for (let i = 0; i < 5; i++) if (!await deliverOne(db, mailer)) break; })()
      .catch(() => console.error(JSON.stringify({ event: 'email.worker_unavailable' }))).finally(() => { active = null; });
  };
  const timer = setInterval(tick, 15000); timer.unref(); tick();
  return async () => { clearInterval(timer); await active; };
}

// ----- Admin page (/admin/communications/email) -----
async function page(db, mailer) {
  const [s, log, counts] = await Promise.all([
    settings(db),
    db('email_outbox as o').leftJoin('staff_users as u', 'u.id', 'o.staff_id').select('o.id', 'o.kind', 'o.status', 'o.attempts', 'o.recipient', 'o.last_error', 'o.created_at', 'o.sent_at', 'o.contact_id', 'u.display_name as staff_name').orderBy('o.created_at', 'desc').limit(50),
    db('email_outbox').select('status').count('* as n').groupBy('status'),
  ]);
  const mask = address => { const [user, domain] = String(address).split('@'); return `${user.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`; };
  return { settings: s, configured: mailer.enabled, sender: mailer.from, log: log.map(r => ({ ...r, recipient: r.kind === 'acknowledgement' ? mask(r.recipient) : r.recipient })),
    counts: Object.fromEntries(counts.map(c => [c.status, Number(c.n)])) };
}
async function save(db, actor, body, mailer) {
  const enabled = body.enabled === 'on';
  if (enabled && !mailer.enabled) throw fail('Email can be turned on only after the server has a verified sender (EMAIL_PROVIDER and EMAIL_FROM). See docs/EMAIL.md.', 409);
  const replyTo = v.text(body.reply_to || '', 'reply-to address', 254, false).toLowerCase();
  if (replyTo && !EMAIL.test(replyTo)) throw fail('Enter a valid reply-to email address, or leave it blank.');
  const subject = v.text(body.ack_subject, 'acknowledgement subject', 150), text = v.text(body.ack_body, 'acknowledgement message', 3000);
  if (!text.includes('{reference}')) throw fail('Keep {reference} in the acknowledgement so people can quote it.');
  await settings(db);
  return db.transaction(async tx => {
    const row = await tx('email_settings').where({ id: 1 }).forUpdate().first();
    if (String(row.version) !== String(body.version)) throw fail('Someone else changed these settings. Reload the page and try again.', 409);
    const values = { enabled, acknowledgements_enabled: body.acknowledgements_enabled === 'on', staff_notices_enabled: body.staff_notices_enabled === 'on', reply_to: replyTo || null, ack_subject: subject, ack_body: text };
    await tx('email_settings').where({ id: 1 }).update({ ...values, version: row.version + 1, updated_by: actor.id, updated_at: tx.fn.now() });
    await audit(tx, actor.id, 'email.settings_saved', 'email_settings', null, { enabled, acknowledgements: values.acknowledgements_enabled, staff_notices: values.staff_notices_enabled });
  });
}
async function retry(db, actor, id) {
  return db.transaction(async tx => {
    const row = await tx('email_outbox').where({ id: v.uuid(id) }).forUpdate().first();
    if (!row || row.status !== 'failed' || !row.body) throw fail('Only failed emails that still have their message can be retried. Refresh the log.', 409);
    await tx('email_outbox').where({ id: row.id }).update({ status: 'pending', attempts: 0, next_attempt_at: tx.fn.now(), last_error: null });
    await audit(tx, actor.id, 'email.retried', 'email', row.id);
  });
}
// Sends a test to the signed-in admin's own address (works only when email is configured and on).
async function test(db, actor, mailer) {
  const s = await settings(db);
  if (!mailer.enabled || !s.enabled) throw fail('Turn email on (with a verified sender) before sending a test.', 409);
  const me = await db('staff_users').where({ id: actor.id }).first();
  const id = crypto.randomUUID();
  await db('email_outbox').insert({ id, event_key: `test:${id}`, kind: 'test', staff_id: me.id, recipient: me.email, subject: 'SRCA test email', body: 'This is a test email from the SRCA website. Email delivery is working.' });
  await audit(db, actor.id, 'email.test_queued', 'email', id);
}
module.exports = { onInquiry, onAssignment, deliverOne, startWorker, page, save, retry, test, reference, MAX_ATTEMPTS };
