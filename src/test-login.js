// Deliberate, documented exception requested by the owner: one temporary LIVE Admin login.
// No password is seeded or stored in source. All normal accounts still require MFA.
const crypto = require('node:crypto');
const { hashPassword, audit } = require('./security');
const NAME = 'test';
function isTestAccount(user) { return user?.login_name === NAME; }
function available(user, now = Date.now()) {
  return isTestAccount(user) && user.active !== false && user.role === 'admin' &&
    Number.isFinite(new Date(user.test_login_until).getTime()) && new Date(user.test_login_until).getTime() > now;
}
async function enable(db, { password, days = 7 }, actor = null) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 200)
    throw Error('Choose a 12–200 character test password.');
  if (!Number.isInteger(days) || days < 1 || days > 7) throw Error('Temporary access must last 1–7 days.');
  const passwordHash = await hashPassword(password);
  return db.transaction(async tx => {
    await tx.raw('SELECT pg_advisory_xact_lock(20261201, 2)');
    if (actor) {
      const current = await require('./access').current(tx, actor);
      if (current.role !== 'admin' || isTestAccount(current))
        throw Object.assign(Error('A permanent Admin must enable or renew shared test access.'), { status: 403 });
    }
    const owner = await tx('staff_users').where({ role: 'admin', active: true }).whereNull('login_name').whereNull('deleted_at').first('id');
    if (!owner) throw Error('Keep a permanent MFA administrator before enabling shared test access.');
    const existing = await tx('staff_users').where({ login_name: NAME }).forUpdate().first();
    const id = existing?.id || crypto.randomUUID();
    const until = new Date(Date.now() + days * 86400000);
    if (existing) {
      if (existing.purged_at || existing.deleted_at) throw Error('The temporary account was archived; review it before reuse.');
      await tx('staff_users').where({ id }).update({ password_hash: passwordHash, role: 'admin', active: true,
        permission_override: null, test_login_until: until, failed_attempts: 0, locked_until: null,
        auth_version: tx.raw('auth_version + 1'), version: tx.raw('version + 1') });
    } else await tx('staff_users').insert({ id, email: 'temporary-test-login@srca.example',
      display_name: 'Shared test Admin', role: 'admin', active: true, login_name: NAME,
      test_login_until: until, password_hash: passwordHash });
    await tx('field_devices').where({ staff_id: id }).update({ revoked_at: tx.fn.now() });
    await audit(tx, actor?.id || null, 'staff.test_login_enabled', 'staff', id, { expires_at: until.toISOString(), full_live_admin: true });
    return { id, username: NAME, expiresAt: until.toISOString() };
  });
}
async function disable(db, actor = null) {
  return db.transaction(async tx => {
    await tx.raw('SELECT pg_advisory_xact_lock(20261201, 2)');
    if (actor && (await require('./access').current(tx, actor)).role !== 'admin')
      throw Object.assign(Error('Only Admin can disable test access.'), { status: 403 });
    const user = await tx('staff_users').where({ login_name: NAME }).forUpdate().first();
    if (!user) return false;
    await tx('staff_users').where({ id: user.id }).update({ active: false, test_login_until: tx.fn.now(),
      auth_version: tx.raw('auth_version + 1'), version: tx.raw('version + 1') });
    await tx('field_devices').where({ staff_id: user.id }).update({ revoked_at: tx.fn.now() });
    await audit(tx, actor?.id || null, 'staff.test_login_disabled', 'staff', user.id);
    return true;
  });
}
module.exports = { NAME, isTestAccount, available, enable, disable };
