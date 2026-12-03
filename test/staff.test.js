const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword, checkPassword, encrypt, newMfaSecret, totp } = require('../src/security');
const staffService = require('../src/staff');
const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Staff tests require a dedicated _test database.');
let db, app, store, config, directory, users;
const password = crypto.randomBytes(24).toString('hex');
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
const inviteToken = html => html.match(/\/staff\/accept#([A-Za-z0-9_-]{43})/)?.[1];
const invitation = extra => ({ display_name: 'Synthetic teammate', email: 'NEW@example.test', role: 'editor', ...extra });
async function login(role = 'admin') {
  const user = users[role], agent = request.agent(app);
  const page = await agent.get('/login');
  await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: user.email, password }).expect(302);
  const mfa = await agent.get('/login/mfa');
  await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(user.email, user.secret).generate() }).expect(302);
  const home = await agent.get('/admin').expect(200);
  return { agent, token: csrf(home.text) };
}
async function createInvite(session, extra = {}) {
  const page = await session.agent.post('/admin/staff/invitations').type('form').send({ ...invitation(extra), _csrf: session.token }).expect(200);
  assert.match(page.text, /Open the prewritten email/);
  const token = inviteToken(page.text); assert.ok(token);
  return token;
}
async function openInvite(token) {
  const agent = request.agent(app);
  const page = await agent.get('/staff/accept').expect(200);
  await agent.post('/staff/invitation').type('form').send({ token, _csrf: csrf(page.text) }).expect(200);
  return { agent, csrf: csrf(page.text), token };
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-staff-'));
  config = loadConfig({ DATABASE_URL: connection, SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), DB_SSL: 'false', UPLOAD_DIRECTORY: directory });
  db = createDatabase(config); await db.migrate.latest();
  const runtime = createApp({ config, db }); app = runtime.app; store = runtime.sessionStore;
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  users = {};
  const encoded = await hashPassword(password);
  for (const role of ['admin', 'editor', 'viewer', 'secondAdmin']) {
    const secret = newMfaSecret();
    const [user] = await db('staff_users').insert({ id: crypto.randomUUID(), display_name: role, email: `${role.toLowerCase()}@example.test`, role: role === 'secondAdmin' ? 'admin' : role, password_hash: encoded, mfa_secret: encrypt(secret, config.encryptionKey) }).returning('*');
    users[role] = { ...user, secret };
  }
});
after(async () => { await store?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('Admin deletes and restores an account without reviving access or losing history', async () => {
  const admin = await login();
  const editor = await login('editor');
  const target = users.editor;
  const route = `/admin/staff/${target.id}`;
  const payload = { _csrf: admin.token, version: target.version, confirm: 'yes' };
  const reset = await staffService.createReset(db, users.admin, target.id);
  const review = await admin.agent.get(`${route}/delete`).expect(200);
  assert.match(review.text, /I confirm this account deletion/);
  await editor.agent.get(`${route}/delete`).expect(403);
  await editor.agent.post(`${route}/delete`).type('form').send({ ...payload, _csrf: editor.token }).expect(403);
  await admin.agent.post(`/admin/staff/${users.admin.id}/delete`).type('form').send(payload).expect(400);
  await admin.agent.post(`${route}/delete`).type('form').send({ ...payload, _csrf: '' }).expect(403);
  await admin.agent.post(`${route}/delete`).type('form').send({ ...payload, confirm: '' }).expect(400);
  await admin.agent.post(`${route}/delete`).type('form').send(payload).expect(303);
  await admin.agent.post(`${route}/delete`).type('form').send(payload).expect(409);
  await editor.agent.get('/admin').expect(302);

  const deleted = await db('staff_users').where({ id: target.id }).first();
  assert.ok(deleted.deleted_at);
  assert.equal(deleted.active, false);
  assert.equal(deleted.auth_version, target.auth_version + 1);
  await assert.rejects(staffService.lookupReset(db, reset.token), /invalid/);
  assert.ok((await db('staff_password_resets').where({ id: reset.id }).first()).revoked_at);
  const team = await admin.agent.get('/admin/team').expect(200);
  assert.match(team.text, /Deleted accounts \(1\)/);
  assert.ok(!team.text.includes(`data-staff-id="${target.id}"`));
  await admin.agent.post(`${route}/access`).type('form').send({ ...payload, version: deleted.version, role: 'editor', active: true }).expect(404);
  await admin.agent.post(`${route}/restore`).type('form').send({ ...payload, version: deleted.version }).expect(303);

  const restored = await db('staff_users').where({ id: target.id }).first();
  assert.equal(restored.deleted_at, null);
  assert.equal(restored.active, false);
  assert.equal(restored.email, target.email);
  const events = await db('audit_events').where({ entity_id: target.id }).pluck('action');
  assert.ok(events.includes('staff.account_deleted'));
  assert.ok(events.includes('staff.account_restored'));
});

test('Manage staff is admin-only; every mutation requires CSRF and validation', async () => {
  await request(app).get('/admin/staff').expect(302).expect('Location', '/login');
  for (const role of ['editor', 'viewer']) {
    const session = await login(role);
    const overview = await session.agent.get('/admin').expect(200); assert.doesNotMatch(overview.text, /href="\/admin\/staff"/);
    await session.agent.get('/admin/staff').expect(403);
    for (const route of ['/admin/staff/invitations', `/admin/staff/${users.editor.id}/access`, `/admin/staff/${users.editor.id}/review`, `/admin/staff/invitations/${crypto.randomUUID()}/revoke`, `/admin/staff/invitations/${crypto.randomUUID()}/replace`]) {
      await session.agent.post(route).type('form').send({ _csrf: session.token, ...invitation() }).expect(403);
    }
  }
  const admin = await login();
  await admin.agent.get('/admin/staff').expect(200);
  for (const route of ['/admin/staff/invitations', `/admin/staff/${users.editor.id}/access`, `/admin/staff/${users.editor.id}/review`, `/admin/staff/invitations/${crypto.randomUUID()}/revoke`, `/admin/staff/invitations/${crypto.randomUUID()}/replace`]) await admin.agent.post(route).type('form').send(invitation()).expect(403);
  for (const extra of [{ role: 'owner' }, { email: 'bad' }, { display_name: '' }]) await admin.agent.post('/admin/staff/invitations').type('form').send({ _csrf: admin.token, ...invitation(extra) }).expect(400);
  await admin.agent.post('/admin/staff/invitations').type('form').send({ _csrf: admin.token, ...invitation({ email: 'EDITOR@EXAMPLE.TEST' }) }).expect(400);
  assert.equal(Number((await db('staff_invitations').count('* as n').first()).n), 0);
});

test('recipient chooses password, cannot alter invited identity/role, and must finish private MFA enrollment', async () => {
  const admin = await login(), token = await createInvite(admin);
  const row = await db('staff_invitations').first();
  assert.equal(row.email, 'new@example.test'); assert.notEqual(row.token_hash, token);
  assert.equal(row.token_hash, crypto.createHash('sha256').update(token).digest('hex'));
  const recipient = await openInvite(token);
  await recipient.agent.post('/staff/accept').type('form').send({ token, password, confirm_password: password }).expect(403);
  await recipient.agent.post('/staff/accept').type('form').send({ _csrf: recipient.csrf, token, password: 'short', confirm_password: 'short' }).expect(400);
  await recipient.agent.post('/staff/accept').type('form').send({ _csrf: recipient.csrf, token, password, confirm_password: 'different' }).expect(400);
  assert.equal(await db('staff_users').where({ email: row.email }).first(), undefined);
  await recipient.agent.post('/staff/accept').type('form').send({ _csrf: recipient.csrf, token, password, confirm_password: password, role: 'admin', email: 'attacker@example.test', active: true }).expect(303).expect('Location', '/login/mfa');
  const user = await db('staff_users').where({ email: row.email }).first();
  assert.equal(user.role, 'editor'); assert.equal(user.mfa_secret, null); assert.ok(await checkPassword(password, user.password_hash));
  await recipient.agent.get('/admin').expect(302).expect('Location', '/login');
  const mfa = await recipient.agent.get('/login/mfa').expect(200);
  const secret = mfa.text.match(/class="secret">([A-Z2-7]+)</)[1];
  await recipient.agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: 'bad' }).expect(401);
  await recipient.agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(user.email, secret).generate() }).expect(302);
  await recipient.agent.get('/admin').expect(200);
  await recipient.agent.get('/admin/staff').expect(403);
  const outsider = request.agent(app), page = await outsider.get('/staff/accept');
  await outsider.post('/staff/invitation').type('form').send({ token, _csrf: csrf(page.text) }).expect(400);
  const audit = JSON.stringify(await db('audit_events').select('detail'));
  for (const privateValue of [token, password, secret, row.email]) assert.ok(!audit.includes(privateValue));
});

test('invitations expire, revoke, replace and reject simultaneous or duplicate acceptance', async () => {
  const admin = await login(), old = await createInvite(admin), row = await db('staff_invitations').first();
  await admin.agent.post('/admin/staff/invitations').type('form').send({ _csrf: admin.token, ...invitation() }).expect(400);
  await db('staff_invitations').where({ id: row.id }).update({ expires_at: db.raw("now() + interval '1 second'") });
  await db.raw("UPDATE staff_invitations SET created_at=now()-interval '3 days', expires_at=now()-interval '1 day' WHERE id=?", [row.id]);
  const publicAgent = request.agent(app), page = await publicAgent.get('/staff/accept');
  const publicCsrf = csrf(page.text);
  await publicAgent.post('/staff/invitation').type('form').send({ _csrf: publicCsrf, token: old }).expect(400);
  const replacement = await admin.agent.post(`/admin/staff/invitations/${row.id}/replace`).type('form').send({ _csrf: admin.token, version: 1 }).expect(200);
  const token = inviteToken(replacement.text); assert.ok(token); assert.notEqual(token, old);
  await admin.agent.post(`/admin/staff/invitations/${row.id}/replace`).type('form').send({ _csrf: admin.token, version: 1 }).expect(409);
  await publicAgent.post('/staff/invitation').type('form').send({ _csrf: publicCsrf, token: old }).expect(400);
  const attempts = await Promise.allSettled([staffService.accept(db, token, password, password), staffService.accept(db, token, password, password)]);
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(Number((await db('staff_users').where({ email: 'new@example.test' }).count('* as n').first()).n), 1);
  const revokedToken = await createInvite(admin, { email: 'revoked@example.test' });
  const revoked = await db('staff_invitations').where({ email: 'revoked@example.test' }).first();
  await admin.agent.post(`/admin/staff/invitations/${revoked.id}/revoke`).type('form').send({ _csrf: admin.token, version: 1 }).expect(200);
  await assert.rejects(staffService.accept(db, revokedToken, password, password), /invalid, expired or already used/);
  await publicAgent.post('/staff/invitation').type('form').send({ _csrf: publicCsrf, token: 'invalid' }).expect(400);
});

test('role changes require confirmation, reject stale writes and invalidate sessions across disable/restore', async () => {
  const admin = await login(), editor = await login('editor');
  const route = `/admin/staff/${users.editor.id}`;
  const values = { _csrf: admin.token, role: 'viewer', active: 'true', version: 1 };
  await admin.agent.post(route + '/review').type('form').send(values).expect(200);
  await admin.agent.post(route + '/access').type('form').send(values).expect(400);
  await admin.agent.post(route + '/access').type('form').send({ ...values, confirm: 'yes' }).expect(303);
  await editor.agent.get('/admin').expect(302);
  assert.equal((await db('staff_users').where({ id: users.editor.id }).first()).role, 'viewer');
  await admin.agent.post(route + '/access').type('form').send({ ...values, confirm: 'yes' }).expect(409);
  await admin.agent.post(route + '/access').type('form').send({ ...values, version: 2, active: 'false', confirm: 'yes' }).expect(303);
  await admin.agent.post(route + '/access').type('form').send({ ...values, version: 3, active: 'true', confirm: 'yes' }).expect(303);
  await editor.agent.get('/admin').expect(302);
  const pending = request.agent(app), page = await pending.get('/login');
  await pending.post('/login').type('form').send({ _csrf: csrf(page.text), email: users.editor.email, password }).expect(302);
  await admin.agent.post(route + '/access').type('form').send({ ...values, version: 4, active: 'false', confirm: 'yes' }).expect(303);
  await admin.agent.post(route + '/access').type('form').send({ ...values, version: 5, active: 'true', confirm: 'yes' }).expect(303);
  await pending.get('/login/mfa').expect(302).expect('Location', '/login');
});

test('self lockout is blocked; concurrent admin demotions retain an active administrator', async () => {
  const actor = users.admin, other = users.secondAdmin;
  await assert.rejects(staffService.changeAccess(db, actor, actor.id, { role: 'viewer', active: 'false', version: 1 }), /another administrator/);
  const result = await Promise.allSettled([
    staffService.changeAccess(db, actor, other.id, { role: 'viewer', active: 'true', version: 1 }),
    staffService.changeAccess(db, other, actor.id, { role: 'viewer', active: 'true', version: 1 }),
  ]);
  assert.equal(result.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(Number((await db('staff_users').where({ role: 'admin', active: true }).count('* as n').first()).n), 1);
});
