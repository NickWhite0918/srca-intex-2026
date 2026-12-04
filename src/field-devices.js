const crypto = require('node:crypto');
const access = require('./access');
const { audit } = require('./security');
const NAME = 'srca.field',
  DAYS = 30,
  MAX_AGE = DAYS * 86400000;
const options = (config) => ({ path: '/', httpOnly: true, secure: config.production, sameSite: 'lax' });
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
function token(req) {
  const value = String(req.headers.cookie || '')
    .split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(NAME + '='))
    ?.slice(NAME.length + 1);
  return /^[a-f0-9]{64}$/.test(value || '') ? value : null;
}
const fieldPath = (requestPath) =>
  /^\/api\/field(?:\/|$)/.test(requestPath) ||
  requestPath === '/field/' ||
  /^\/field\/corrections(?:\/|$)/.test(requestPath);
async function forget(db, req, res, config) {
  const value = token(req);
  if (value)
    await db('field_devices')
      .where({ token_hash: hash(value) })
      .whereNull('revoked_at')
      .update({ revoked_at: db.fn.now() });
  res.clearCookie(NAME, options(config));
}
async function issue(db, req, res, config, user) {
  await forget(db, req, res, config);
  if (require('./test-login').isTestAccount(user)) return false;
  return db.transaction(async (tx) => {
    const current = await access.current(tx, user);
    if (!access.can(current, 'field.submit')) return false;
    const value = crypto.randomBytes(32).toString('hex'),
      id = crypto.randomUUID();
    await tx('field_devices').insert({
      id,
      staff_id: current.id,
      token_hash: hash(value),
      auth_version: current.auth_version,
      expires_at: new Date(Date.now() + MAX_AGE),
    });
    await audit(tx, current.id, 'field.device_remembered', 'field_device', id, { days: DAYS });
    res.cookie(NAME, value, { ...options(config), maxAge: MAX_AGE });
    return true;
  });
}
async function resolve(db, req, res, config) {
  const value = token(req);
  if (!value || !fieldPath(req.path)) return null;
  const device = await db('field_devices as d')
    .join('staff_users as u', 'u.id', 'd.staff_id')
    .where({ 'd.token_hash': hash(value), 'u.active': true })
    .whereNull('d.revoked_at')
    .where('d.expires_at', '>', db.fn.now())
    .whereColumn('d.auth_version', 'u.auth_version')
    .select(
      'u.id',
      'u.display_name',
      'u.email',
      'u.role',
      'u.auth_version',
      'u.permission_override',
      'd.expires_at',
    )
    .first();
  if (!device) {
    res.clearCookie(NAME, options(config));
    return null;
  }
  const user = await access.load(db, device);
  if (!access.can(user, 'field.submit')) {
    res.clearCookie(NAME, options(config));
    return null;
  }
  req.fieldDevice = { expiresAt: device.expires_at };
  // Deliberately do not set session.userId: this credential never grants admin/CRM/content access.
  return user;
}
async function status(db, req, user) {
  const value = token(req);
  if (!value || !user) return null;
  const row = await db('field_devices')
    .where({ token_hash: hash(value), staff_id: user.id, auth_version: user.auth_version })
    .whereNull('revoked_at')
    .where('expires_at', '>', db.fn.now())
    .first('expires_at');
  return row ? { expiresAt: row.expires_at } : null;
}
module.exports = { status, NAME, MAX_AGE, token, fieldPath, issue, resolve, forget };
