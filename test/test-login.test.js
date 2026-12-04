const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword, encrypt, decrypt, totp, newMfaSecret } = require('../src/security');
const testLogin = require('../src/test-login');
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw Error('Use a dedicated _test database.');
const password = crypto.randomBytes(24).toString('hex');
let db, app, store, owner, config;
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
async function signIn(email, pass = password, extra = {}) {
  const agent = request.agent(app), page = await agent.get('/login');
  const result = await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email, password: pass, ...extra });
  return { agent, result };
}
before(async () => {
  config = loadConfig({ DATABASE_URL: url, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') });
  db = createDatabase(config); await db.migrate.latest();
  const runtime = createApp({ config, db, external: { rate: async () => null, weather: async () => null } });
  app = runtime.app; store = runtime.sessionStore;
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  owner = { id: crypto.randomUUID(), email: 'permanent@example.test', display_name: 'Permanent owner', role: 'admin', active: true, auth_version: 1 };
  await db('staff_users').insert({ ...owner, password_hash: await hashPassword(password), mfa_secret: encrypt(newMfaSecret(), config.encryptionKey) });
  await db('communication_settings').insert({ id: 1 }).onConflict('id').ignore();
  await db('customer_message_settings').insert({ id: 1 }).onConflict('id').ignore();
});
after(async () => { await store?.close(); await db?.destroy(); });

test('normal staff still require MFA and request parameters cannot request the exception', async () => {
  assert.equal(await db('staff_users').where({ login_name: 'test' }).first(), undefined);
  const normal = await signIn(owner.email, password, { skip_mfa: 'yes', login_name: 'test', test_login_until: '2099-01-01' });
  assert.equal(normal.result.status, 302); assert.equal(normal.result.headers.location, '/login/mfa');
  await normal.agent.get('/admin').expect(302);
  assert.equal((await signIn('test')).result.status, 401);
});

test('only a provisioned unexpired test account gets full live Admin without MFA or remembered devices', async () => {
  const enabled = await testLogin.enable(db, { password });
  const login = await signIn('TEST', password, { remember_field: 'yes' });
  assert.equal(login.result.status, 302); assert.equal(login.result.headers.location, '/admin');
  assert.doesNotMatch((login.result.headers['set-cookie'] || []).join(';'), /srca\.field=[a-f0-9]{64}/);
  assert.equal(Number((await db('field_devices').where({ staff_id: enabled.id }).count('* as n').first()).n), 0);
  for (const route of ['/admin', '/admin/contacts', '/admin/team', '/admin/settings', '/admin/handoff']) {
    const page = await login.agent.get(route).expect(200); assert.match(page.text, /Shared test Admin/);
  }
  await login.agent.get('/admin/contacts/export').expect(200);
  const row = await db('staff_users').where({ id: enabled.id }).first();
  assert.equal(row.role, 'admin'); assert.equal(row.mfa_secret, null);
  assert.notEqual(row.password_hash, password);
  assert.ok(new Date(row.test_login_until) - Date.now() <= 7 * 86400000);
  const audit = await db('audit_events').where({ action: 'staff.test_password_login' }).first();
  assert.ok(audit); assert.ok(!JSON.stringify(audit).includes(password));
});

test('wrong passwords and missing CSRF fail; expiry and disable revoke existing sessions', async () => {
  const enabled = await testLogin.enable(db, { password });
  assert.equal((await signIn('test', 'incorrect-password')).result.status, 401);
  await request(app).post('/login').type('form').send({ email: 'test', password }).expect(403);
  const login = await signIn('test');
  await db('staff_users').where({ id: enabled.id }).update({ test_login_until: new Date(Date.now() - 1000) });
  await login.agent.get('/admin').expect(302);
  assert.equal((await signIn('test')).result.status, 401);
  await testLogin.enable(db, { password });
  const second = await signIn('test');
  const page = await second.agent.get('/admin/team').expect(200);
  await second.agent.post('/admin/test-login/disable').type('form').send({ _csrf: csrf(page.text) }).expect(303);
  await second.agent.get('/admin').expect(302);
  assert.equal((await signIn('test')).result.status, 401);
});

test('temporary access cannot replace the last permanent Admin and cannot renew past seven days', async () => {
  const enabled = await testLogin.enable(db, { password });
  const actor = await db('staff_users').where({ id: enabled.id }).first();
  const target = await db('staff_users').where({ id: owner.id }).first();
  await assert.rejects(require('../src/staff').changeDeletion(db, actor, owner.id, { confirm: 'yes', version: target.version }, true), /permanent administrator/);
  await assert.rejects(testLogin.enable(db, { password, days: 8 }), /1–7 days/);
  const login = await signIn('test');
  await testLogin.enable(db, { password: password + 'x' });
  await login.agent.get('/admin').expect(302);
  assert.equal((await signIn('test', password)).result.status, 401);
  assert.equal((await signIn('test', password + 'x')).result.status, 302);
});

test('permanent Admin enables through a confirmed CSRF form; shared testing cannot renew itself', async () => {
  const login = await signIn(owner.email);
  const row = await db('staff_users').where({ id: owner.id }).first();
  const mfa = await login.agent.get('/login/mfa').expect(200);
  await login.agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(owner.email, decrypt(row.mfa_secret, config.encryptionKey)).generate() }).expect(302);
  const page = await login.agent.get('/admin/team').expect(200), token = csrf(page.text);
  assert.match(page.text, /Enable seven-day test login/);
  await login.agent.post('/admin/test-login/enable').type('form').send({ confirm: 'yes', password, confirm_password: password }).expect(403);
  await login.agent.post('/admin/test-login/enable').type('form').send({ _csrf: token, password, confirm_password: password }).expect(400);
  await login.agent.post('/admin/test-login/enable').type('form').send({ _csrf: token, confirm: 'yes', password, confirm_password: password }).expect(303);
  const guide = await login.agent.get('/admin/handoff/guide').expect(200);
  assert.match(guide.headers['content-disposition'], /SRCA-Handoff\.md/);
  assert.match(guide.text, /Former student credentials/);
  const shared = await signIn('test'), team = await shared.agent.get('/admin/team').expect(200);
  await shared.agent.post('/admin/test-login/enable').type('form').send({ _csrf: csrf(team.text), confirm: 'yes', password, confirm_password: password }).expect(403);
});
