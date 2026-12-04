// December 3 polish pass: shared layout fixes and footer links that fit who is signed in.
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
const { seed } = require('../db/seed');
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
  await agent.get('/admin').expect(200);
  return agent;
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-design-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config);
  await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: offline() }));
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  const secret = newMfaSecret();
  admin = { id: crypto.randomUUID(), email: 'design-admin@example.test', secret };
  await db('staff_users').insert({ id: admin.id, email: admin.email, display_name: 'Design admin', role: 'admin', password_hash: await hashPassword(password), mfa_secret: encrypt(secret, config.encryptionKey) });
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('the public footer offers the staff workspace, not sign-in, to signed-in staff', async () => {
  const visitor = (await request(app).get('/about').expect(200)).text;
  assert.match(visitor, /<a href="\/login">Staff Sign-in<\/a>/);
  const agent = await login();
  const staff = (await agent.get('/about').expect(200)).text;
  assert.match(staff, /<footer[\s\S]*<a href="\/admin">Staff Workspace<\/a>/);
  assert.doesNotMatch(staff, /<footer[\s\S]*Staff Sign-in/);
});

test('public prose names the organization SRCA consistently (SR&C stays only in source citations)', async () => {
  for (const url of ['/our-work', '/businesses']) {
    const text = (await request(app).get(url).expect(200)).text.replace(/<[^>]+>/g, ' ');
    const uses = text.match(/[^.]{0,30}SR&amp;C[^.]{0,30}/g) || [];
    for (const use of uses) assert.match(use, /SR&amp;C program data/, `${url}: ${use.trim()}`);
  }
});
