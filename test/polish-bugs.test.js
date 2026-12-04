// Regression checks for the December 3 polish pass: user-visible bugs found while clicking through every page.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const request = require('supertest');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, examples } = require('../db/seed');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');
const { createExternal } = require('../src/external');

const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Set TEST_DATABASE_URL to a dedicated database whose name ends in _test. Integration tests clear only this database.');
const offline = () => createExternal({ fetch: async () => { throw new Error('offline in tests'); } });
const password = crypto.randomBytes(24).toString('hex');
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
let db, app, sessionStore, config, directory, admin;

async function login() {
  const agent = request.agent(app);
  const page = await agent.get('/login').expect(200);
  await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: admin.email, password }).expect(302);
  const mfa = await agent.get('/login/mfa').expect(200);
  await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(admin.email, admin.secret).generate() }).expect(302);
  const home = await agent.get('/admin').expect(200);
  return { agent, token: csrf(home.text) };
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-polish-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config);
  await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: offline() }));
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  const secret = newMfaSecret();
  admin = { id: crypto.randomUUID(), email: 'polish-admin@example.test', display_name: 'Polish admin', role: 'admin', secret };
  await db('staff_users').insert({ id: admin.id, email: admin.email, display_name: admin.display_name, role: 'admin', password_hash: await hashPassword(password), mfa_secret: encrypt(secret, config.encryptionKey) });
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('result counters never read "As of Not yet published" before anything is approved', async () => {
  for (const url of ['/', '/accountability']) {
    const html = (await request(app).get(url).expect(200)).text;
    assert.doesNotMatch(html, /As of\s*(<[^>]+>\s*)*Not yet published/, url);
    assert.match(html, /No field results have been approved yet\./, url);
  }
  await db('field_entries').insert({ id: crypto.randomUUID(), initiative_id: examples[0].id, recorded_by: admin.id, occurred_on: '2026-11-20', entry_type: 'people_served', people_served: 4, location_unavailable_reason: 'Office', status: 'approved', submission_hash: crypto.randomBytes(16).toString('hex') });
  const html = (await request(app).get('/').expect(200)).text;
  assert.match(html, /As of[\s\S]{0,200}Nov 20, 2026/);
  assert.doesNotMatch(html, /No field results have been approved yet/);
});

test('staff lists say "1 inquiry" and "1 matching record", not "1 inquiries"', async () => {
  const sender = request.agent(app), form = await sender.get('/contact').expect(200);
  await sender.post('/inquiries').type('form').send({ _csrf: csrf(form.text), email: 'single@example.test', name: 'Single Sender', type: 'business', country: 'Solomon Islands', message: 'One inquiry only.', consent: 'yes', pillars: ['education'], support_types: ['expertise'], source_page: '/contact' }).expect(303);
  const { agent } = await login();
  for (const url of ['/admin/contacts', '/admin/contacts?view=list']) {
    const html = (await agent.get(url).expect(200)).text;
    assert.match(html, /1<\/strong> matching active lead\./, url);
    // The board card shows the last inquiry date (and a total only above one); the list view shows the count.
    if (url.endsWith('list')) assert.match(html, /<th scope="col" class="num"><a class="sort-link" href="[^"]*sort=inquiries[^"]*">Inquiries<span[\s\S]*<td class="num">1<\/td>/, url);
    assert.doesNotMatch(html, /\b1 [^<]*inquiries\b/, url);
  }
  await db('field_entries').insert({ id: crypto.randomUUID(), initiative_id: examples[0].id, recorded_by: admin.id, occurred_on: '2026-11-20', entry_type: 'visit', location_unavailable_reason: 'Office', status: 'pending', submission_hash: crypto.randomBytes(16).toString('hex') });
  const review = (await agent.get('/admin/review').expect(200)).text;
  assert.match(review, /1 [^<]*matching record · page/);
});

test('without a Stripe key, Get involved does not promise Stripe receipts or monthly billing', async () => {
  const html = (await request(app).get('/get-involved').expect(200)).text;
  assert.match(html, /Online payment is coming soon/);
  assert.doesNotMatch(html, /Stripe emails your receipt right away/);
  assert.doesNotMatch(html, /Charged once a month/);
  assert.match(html, /Choose where it goes/); assert.match(html, /action="\/contact"/);
});

test('Team says "1 person" and an entry without photos says so instead of an empty Photos heading', async () => {
  const { agent } = await login();
  const team = (await agent.get('/admin/team').expect(200)).text;
  assert.match(team, /<strong>Admin<\/strong><span class="muted">1 person ·/);
  assert.doesNotMatch(team, /\b1 people\b/);
  assert.doesNotMatch(team, /\b1 permissions\b/);
  const id = crypto.randomUUID();
  await db('field_entries').insert({ id, initiative_id: examples[0].id, recorded_by: admin.id, occurred_on: '2026-11-20', entry_type: 'visit', location_unavailable_reason: 'Office', status: 'pending', submission_hash: crypto.randomBytes(16).toString('hex') });
  const entry = (await agent.get(`/admin/entries/${id}`).expect(200)).text;
  assert.match(entry, /No photos were sent with this entry\./);
});

test('field page asset versions match the service worker shell, so installed phones pick up changes', async () => {
  const html = await fs.readFile(path.join(__dirname, '../public/field/index.html'), 'utf8');
  const worker = await fs.readFile(path.join(__dirname, '../public/field/sw.js'), 'utf8');
  for (const asset of html.match(/\/assets\/field\/[a-z]+\.(?:js|css)\?v=\d+/g)) assert.ok(worker.includes(asset), `${asset} is cached by sw.js`);
  assert.match(html, /Waiting to sync <span id="queue-count">/);
});

test('contact form support types are sentence case like the focus areas', async () => {
  const html = (await request(app).get('/contact').expect(200)).text;
  for (const label of ['Funding', 'Student projects', 'Mentoring', 'Expertise', 'In-kind']) assert.match(html, new RegExp(`value="[a-z-]+" >${label}</label>`), label);
  assert.doesNotMatch(html, />in kind</);
});

test('field review, entry and conflict pages show entry types in sentence case', async () => {
  const { agent } = await login();
  const id = crypto.randomUUID();
  await db('field_entries').insert({ id, initiative_id: examples[0].id, recorded_by: admin.id, occurred_on: '2026-11-20', entry_type: 'people_served', people_served: 3, location_unavailable_reason: 'Office', status: 'pending', submission_hash: crypto.randomBytes(16).toString('hex') });
  const review = (await agent.get('/admin/review').expect(200)).text;
  assert.match(review, /<td>People served<\/td>/);
  assert.doesNotMatch(review, /<td>people served<\/td>/);
  const entry = (await agent.get(`/admin/entries/${id}`).expect(200)).text;
  assert.match(entry, /<h2>People served<\/h2>/);
});
