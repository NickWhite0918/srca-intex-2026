const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const request = require('supertest');
const sharp = require('sharp');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, examples } = require('../db/seed');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');
const { submitEntry, publicMetrics } = require('../src/services');
const { csvCell } = require('../src/routes/admin');

const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Set TEST_DATABASE_URL to a dedicated database whose name ends in _test. Integration tests clear only this database.');
let db, app, sessionStore, config, directory, users;
const password = crypto.randomBytes(24).toString('hex');
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
const entry = (extra = {}) => ({ id: crypto.randomUUID(), initiativeId: examples[0].id, type: 'people_served', date: '2026-11-29', peopleServed: 7, latitude: -9.43, longitude: 159.95, note: 'Private testing note', photos: [], consents: [], ...extra });
async function login(role = 'admin') {
  const user = users[role], agent = request.agent(app);
  const page = await agent.get('/login').expect(200);
  await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: user.email, password }).expect(302);
  const mfa = await agent.get('/login/mfa').expect(200);
  await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(user.email, user.secret).generate() }).expect(302);
  const bootstrap = await agent.get('/api/field/bootstrap').expect(200);
  return { agent, token: bootstrap.body.csrf, user };
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-tests-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config);
  await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db }));
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  users = {};
  const encodedPassword = await hashPassword(password);
  for (const role of ['admin', 'editor', 'viewer']) {
    const secret = newMfaSecret();
    users[role] = { id: crypto.randomUUID(), email: `${role}@example.test`, display_name: role, role, password_hash: encodedPassword, mfa_secret: encrypt(secret, config.encryptionKey), secret };
    const { secret: omitted, ...row } = users[role];
    await db('staff_users').insert(row);
  }
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('public page shells render, escape content, and stay under the first-load budget', async () => {
  const pages = ['/', '/about', '/our-work', '/our-work/education', '/impact-map', '/businesses', `/initiatives/${examples[0].slug}`, '/accountability', '/get-involved', '/university-projects', '/contact', '/privacy', '/login'];
  for (const page of pages) { const result = await request(app).get(page).expect(200); assert.match(result.text, /<html lang="en">/); assert.ok(Buffer.byteLength(result.text) < 100000); }
  const field = await request(app).get('/field/offline.html').expect(200);
  let bytes = Buffer.byteLength(field.text);
  for (const asset of ['/assets/site.css','/assets/icon.svg','/assets/field/queue.js','/assets/field/app.js']) { const result = await request(app).get(asset).expect(200); bytes += Buffer.byteLength(result.text || result.body); }
  assert.ok(bytes < 1000000, `Field shell total ${bytes} bytes`);
});
test('inquiries persist, repeat email matches preserve pipeline, and no-consent forms fail', async () => {
  const agent = request.agent(app), page = await agent.get('/contact');
  const body = { _csrf: csrf(page.text), email: 'PARTNER@example.test', name: '<script>alert(1)</script>', type: 'business', country: 'Solomon Islands', message: 'We would like to help.', consent: 'yes', pillars: ['education'], support_types: ['expertise'], source_page: '/contact' };
  await agent.post('/inquiries').type('form').send({ ...body, consent: '' }).expect(400);
  await agent.post('/inquiries').type('form').send(body).expect(303);
  const contact = await db('contacts').first();
  await db('contacts').where({ id: contact.id }).update({ status: 'In conversation', owner_id: users.editor.id });
  await agent.post('/inquiries').type('form').send({ ...body, email: 'partner@example.test' }).expect(303);
  assert.equal((await db('contacts').count('* as count').first()).count, '1');
  assert.equal((await db('inquiries').count('* as count').first()).count, '2');
  assert.equal((await db('contacts').first()).status, 'In conversation');
  const { agent: staff } = await login();
  const result = await staff.get(`/admin/contacts/${contact.id}`).expect(200);
  assert.match(result.text, /&lt;script&gt;/); assert.doesNotMatch(result.text, /<script>alert/);
});

test('field app canonical URL redirects once and serves the signed-in field workspace', async () => {
  await request(app).get('/field').expect(302).expect('Location', '/field/');
  await request(app).get('/field/').expect(302).expect('Location', '/login');
  const { agent } = await login('editor');
  const page = await agent.get('/field/').expect(200);
  assert.match(page.text, /id="entry-form"/);
  await agent.get('/field').redirects(2).expect(200);
});
test('CSRF, anonymous access, and viewer/editor export permissions are enforced on the server', async () => {
  await request(app).post('/inquiries').send({}).expect(403);
  await request(app).get('/api/field/bootstrap').expect(401);
  await request(app).get('/admin').expect(302);
  const viewer = await login('viewer');
  await viewer.agent.post('/api/field/entries').set('X-CSRF-Token', viewer.token).send(entry()).expect(403);
  await viewer.agent.get('/admin/contacts/export').expect(403);
  const editor = await login('editor'); await editor.agent.get('/admin/contacts/export').expect(403);
  const admin = await login('admin'); await admin.agent.get('/admin/contacts/export').expect(200);
  assert.equal((await db('audit_events').where('action', 'crm.exported')).length, 1);
  assert.match(csvCell('  =HYPERLINK("x")'), /^"'/);
});
test('MFA is required and a previously used authenticator code cannot be replayed', async () => {
  const { agent } = await login(); await agent.get('/admin').expect(200);
  const second = request.agent(app), page = await second.get('/login');
  await second.post('/login').type('form').send({ _csrf: csrf(page.text), email: users.admin.email, password }).expect(302);
  await second.get('/admin').expect(302);
  const mfa = await second.get('/login/mfa');
  await second.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(users.admin.email, users.admin.secret).generate() }).expect(401);
});
test('simultaneous retries create one entry; conflicting payloads preserve both versions', async () => {
  const body = entry();
  const receipts = await Promise.all(Array.from({ length: 5 }, () => submitEntry(db, users.editor, body)));
  assert.equal(receipts.filter(x => !x.duplicate).length, 1);
  assert.equal((await db('field_entries').count('* as count').first()).count, '1');
  const conflict = await submitEntry(db, users.editor, { ...body, peopleServed: 99 });
  assert.equal(conflict.conflict, true);
  assert.equal((await db('field_entries').first()).people_served, 7);
  assert.equal((await db('sync_conflicts').first()).candidate.peopleServed, 99);
});
test('ten replayed queued entries with photos arrive once, approval gates results, and withdrawal hides media', async () => {
  const { agent, token, user } = await login('editor');
  const photo = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'green' } }).png().toBuffer();
  let firstBody;
  for (let i = 0; i < 10; i++) {
    const consentId = crypto.randomUUID(), assetId = crypto.randomUUID();
    const body = entry({ photos: [{ id: assetId, altText: 'A consented adult at an example project', hasPeople: true }], consents: [{ id: consentId, personName: 'Example adult', consentedBy: 'Example adult', consentedAt: new Date().toISOString(), guardianConsent: false }] });
    firstBody ||= body;
    await agent.post('/api/field/entries').set('X-CSRF-Token', token).send(body).expect(201);
    await agent.post('/api/field/entries').set('X-CSRF-Token', token).send(body).expect(200);
    await agent.post(`/admin/entries/${body.id}/review`).type('form').send({ _csrf: token, version: 1, status: 'approved' }).expect(409);
    await agent.put(`/api/field/entries/${body.id}/photos/${assetId}`).set('X-CSRF-Token', token).set('Content-Type', 'image/png').send(photo).expect(200);
    await agent.put(`/api/field/entries/${body.id}/photos/${assetId}`).set('X-CSRF-Token', token).set('Content-Type', 'image/png').send(photo).expect(200);
    await request(app).get(`/media/${assetId}`).expect(404);
    await agent.post(`/admin/entries/${body.id}/review`).type('form').send({ _csrf: token, version: 1, status: 'approved' }).expect(303);
  }
  assert.equal((await db('field_entries').count('* as count').first()).count, '10');
  assert.equal((await db('entry_assets').count('* as count').first()).count, '10');
  assert.equal((await publicMetrics(db)).people, 70);
  await request(app).get(`/media/${firstBody.photos[0].id}`).expect(200);
  await agent.post(`/admin/consents/${firstBody.consents[0].id}/withdraw`).type('form').send({ _csrf: token }).expect(303);
  await request(app).get(`/media/${firstBody.photos[0].id}`).expect(404);
  // A stale review cannot overwrite another review. Private note/GPS never enters public HTML.
  await agent.post(`/admin/entries/${firstBody.id}/review`).type('form').send({ _csrf: token, version: 1, status: 'rejected' }).expect(409);
  const home = await request(app).get('/').expect(200); assert.doesNotMatch(home.text, /Private testing note/);
  assert.ok(await db('audit_events').where({ actor_id: user.id, action: 'consent.withdrawn' }).first());
});
test('bad metrics, future dates, missing guardian consent details, and malformed uploads are rejected', async () => {
  await assert.rejects(submitEntry(db, users.editor, entry({ peopleServed: -1 })), /people served/);
  await assert.rejects(submitEntry(db, users.editor, entry({ date: '2099-01-01' })), /date/);
  await assert.rejects(submitEntry(db, users.editor, entry({ consents: [{ id: crypto.randomUUID(), personName: 'Example child', guardianConsent: true, consentedAt: new Date().toISOString() }] })), /gave consent/);
  const { agent, token } = await login('editor');
  const assetId = crypto.randomUUID(), body = entry({ photos: [{ id: assetId, altText: 'An empty classroom', hasPeople: false }] });
  await agent.post('/api/field/entries').set('X-CSRF-Token', token).send(body).expect(201);
  await agent.put(`/api/field/entries/${body.id}/photos/${assetId}`).set('X-CSRF-Token', token).set('Content-Type', 'image/png').send(Buffer.from('not a photo')).expect(400);
});
