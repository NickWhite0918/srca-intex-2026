const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const request = require('supertest');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');
const { submitInquiry } = require('../src/services');
const { recordDonation } = require('../src/donations');
const crm = require('../src/crm');
const messages = require('../src/communications');
const { fieldMap } = require('../src/maps');
const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw Error('Use a dedicated _test database.');
let db, app, store, config, users, directory, encoded;
const password = crypto.randomBytes(24).toString('hex');
const privateWebhook = 'https://hooks.slack.com/services/TESTWORKSPACE/TESTCHANNEL/NotARealSecret';
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
const lead = extra => ({ display_name: 'Synthetic Lead', email: 'lead@example.test', country: 'Test country', type: 'donor', phone: '+677 555 0100', owner_id: users.admin.id, ...extra });
const settings = extra => ({ version: 1, webhook: privateWebhook, slack_enabled: 'yes', on_lead: 'yes', on_donation: 'yes', email_drafts_enabled: 'yes', sms_drafts_enabled: 'yes', signature: 'Synthetic SRCA', ...extra });
async function login(role) {
  const user = users[role], agent = request.agent(app), page = await agent.get('/login');
  await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: user.email, password }).expect(302);
  const mfa = await agent.get('/login/mfa');
  await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(user.email, user.secret).generate() }).expect(302);
  return { agent, token: csrf((await agent.get('/admin').expect(200)).text) };
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-comms-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config); await db.migrate.latest(); encoded = await hashPassword(password);
  const runtime = createApp({ config, db }); app = runtime.app; store = runtime.sessionStore;
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  await db('communication_settings').insert({ id: 1 }).onConflict('id').merge({ version: 1, slack_enabled: false, webhook_encrypted: null, on_lead: true, on_inquiry: false, on_donation: true, on_assignment: false, email_drafts_enabled: true, sms_drafts_enabled: true, updated_by: null });
  await require('../db/migrations/202612010005_communications').seedTemplates(db);
  users = {};
  for (const role of ['admin', 'editor', 'viewer']) {
    const secret = newMfaSecret();
    const [row] = await db('staff_users').insert({ id: crypto.randomUUID(), display_name: 'Synthetic ' + role, permission_override:role==='viewer'?JSON.stringify({'crm.view':true,'crm.all':true}):null, email: role + '@example.test', role, password_hash: encoded, mfa_secret: encrypt(secret, config.encryptionKey) }).returning('*');
    users[role] = { ...row, secret };
  }
});
after(async () => { await store?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('map coordinates and webhook targets are bounded; placeholder substitution does not recurse', () => {
  assert.equal(fieldMap({ latitude: null, longitude: null }), null);
  assert.equal(fieldMap({ latitude: 'bad', longitude: 0 }), null);
  const url = new URL(fieldMap({ latitude: 0, longitude: 0 })); assert.equal(url.searchParams.get('marker'), '0,0');
  assert.equal(new URL(fieldMap({ latitude: -90, longitude: 180 })).hostname, 'www.openstreetmap.org');
  assert.equal(messages.webhook(privateWebhook), privateWebhook);
  for (const url of ['http://hooks.slack.com/services/T/B/X', 'https://evil.example/services/T/B/X', privateWebhook + '?redirect=evil', 'https://user@hooks.slack.com/services/T/B/X']) assert.throws(() => messages.webhook(url));
  assert.equal(messages.fill('Hello {name}, {owner_name}', { name: '{owner_name}', owner_name: 'Staff' }), 'Hello {owner_name}, Staff');
  assert.equal(messages.phoneNumber('+677 (555) 0100'), '+6775550100'); assert.equal(messages.phoneNumber('not a phone'), '');
});

test('admin settings encrypt the webhook, enforce CSRF and stale versions; staff get editable drafts', async () => {
  const admin = await login('admin'), editor = await login('editor'), viewer = await login('viewer');
  for (const session of [editor, viewer]) {
    await session.agent.get('/admin/communications').expect(403);
    await session.agent.post('/admin/communications/settings').type('form').send({ _csrf: session.token, ...settings() }).expect(403);
  }
  await admin.agent.post('/admin/communications/settings').type('form').send(settings()).expect(403);
  await admin.agent.post('/admin/communications/settings').type('form').send({ _csrf: admin.token, ...settings() }).expect(200);
  const row = await db('communication_settings').first(); assert.ok(row.webhook_encrypted && !row.webhook_encrypted.includes(privateWebhook));
  const page = await admin.agent.get('/admin/communications').expect(200); assert.ok(!page.text.includes(privateWebhook));
  await admin.agent.post('/admin/communications/settings').type('form').send({ _csrf: admin.token, ...settings() }).expect(409);
  const contact = await crm.saveContact(db, users.admin, null, lead());
  const detail = await editor.agent.get('/admin/contacts/' + contact.id).expect(200);
  assert.match(detail.text, /Open email draft/); assert.match(detail.text, /Synthetic admin/); assert.match(detail.text, /Open text draft/);
  assert.doesNotMatch((await viewer.agent.get('/admin/contacts/' + contact.id)).text, /id="draft-composer"/);
  await editor.agent.post(`/admin/contacts/${contact.id}/draft-preferences`).type('form').send({ _csrf: editor.token, version: contact.version, sms_drafts_enabled: 'yes' }).expect(303);
  const updated = await db('contacts').where({ id: contact.id }).first(); assert.equal(updated.email_drafts_enabled, false);
  await assert.rejects(crm.saveDraftPreferences(db, users.editor, contact.id, { version: contact.version }), /another session/);
  const template = await db('message_templates').where({ type: 'donor' }).first();
  await messages.saveTemplate(db, users.admin, 'donor', { version: template.version, subject: 'Hello {name}', email_body: 'Dear {name}, from {owner_name}', sms_body: 'Hello {name}' });
  const draft = await messages.drafts(db, updated); assert.equal(draft.subject, 'Hello Synthetic Lead'); assert.equal(draft.emailEnabled, false);
  await assert.rejects(messages.saveTemplate(db, users.admin, 'donor', { version: template.version, subject: 'Old', email_body: 'Old', sms_body: 'Old' }), /Another administrator/);
  assert.ok(!JSON.stringify(await db('audit_events').pluck('detail')).includes(privateWebhook));
});

test('arrival events commit once, Slack failures retain work, and concurrent workers claim a row once', async () => {
  await messages.saveSettings(db, users.admin, settings(), config);
  const inquiry = { email: 'arrival@example.test', name: 'Private Sender', type: 'business', country: 'Test', message: 'Private inquiry message', consent: 'yes', pillars: ['education'], support_types: ['expertise'] };
  await submitInquiry(db, inquiry); await submitInquiry(db, inquiry);
  assert.equal(Number((await db('notification_outbox').where({ kind: 'lead' }).count('* as n').first()).n), 1);
  const payloads = [], success = async (url, options) => { assert.equal(url, privateWebhook); payloads.push(JSON.parse(options.body)); return { ok: true, status: 200, text: async () => 'ok' }; };
  await Promise.all([messages.deliverOne(db, config, success), messages.deliverOne(db, config, success)]);
  assert.equal(payloads.length, 1); const text = payloads[0].text;
  for (const value of [inquiry.name, inquiry.email, inquiry.message]) assert.ok(!text.includes(value));
  const gift = { id: 'cs_test_SyntheticComms123', status: 'complete', payment_status: 'paid', mode: 'payment', amount_total: 1500, currency: 'usd', livemode: false, customer_details: { email: 'donor@example.test', name: 'Private Donor' } };
  await recordDonation(db, gift); await recordDonation(db, gift);
  assert.equal(Number((await db('notification_outbox').where({ kind: 'donation' }).count('* as n').first()).n), 1);
  const failed = async () => { throw Error('network failed with a secret that must never be logged'); };
  await messages.deliverOne(db, config, failed);
  const pending = await db('notification_outbox').where({ status: 'pending', attempts: 1 }).first(); assert.ok(pending); assert.ok(!pending.last_error.includes('secret'));
  assert.equal(Number((await db('donations').count('* as n').first()).n), 1);
  await db('communication_settings').update({ slack_enabled: false }); assert.equal(await messages.deliverOne(db, config, success), false);
});
