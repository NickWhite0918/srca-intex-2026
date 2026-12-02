const crypto = require('node:crypto');
const { promisify } = require('node:util');
const OTPAuth = require('otpauth');
const scrypt = promisify(crypto.scrypt);
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 });
  return `${salt}:${hash.toString('hex')}`;
}
async function checkPassword(password, encoded) {
  const [salt, hex] = encoded.split(':');
  const hash = await scrypt(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 });
  return hex.length === hash.length * 2 && crypto.timingSafeEqual(hash, Buffer.from(hex, 'hex'));
}
function encrypt(text, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
function decrypt(encoded, key) {
  const data = Buffer.from(encoded, 'base64');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}
function totp(email, secret) { return new OTPAuth.TOTP({ issuer: 'SRCA', label: email, algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }); }
function newMfaSecret() { return new OTPAuth.Secret({ size: 20 }).base32; }
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
async function audit(db, actorId, action, entityType, entityId, detail = {}) {
  await db('audit_events').insert({ actor_id: actorId || null, action, entity_type: entityType, entity_id: entityId || null, detail: JSON.stringify(detail) });
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return req.path.startsWith('/api/') ? res.status(401).json({ error: req.path.startsWith('/api/crm/') ? 'Sign in again, then refresh the CRM board before making changes.' : 'Sign in again before syncing. Your local entries are still saved.' }) : res.redirect('/login');
    if (!roles.includes(req.user.role)) return req.path.startsWith('/api/') ? res.status(403).json({ error: 'Your account does not have access to this action.' }) : res.status(403).render('message', { title: 'Access restricted', message: 'Your account does not have access to this action.' });
    next();
  };
}
function rateLimit(db, config, name, maximum) {
  return async (req, res, next) => {
    try {
      const key = crypto.createHmac('sha256', config.sessionSecret).update(`${name}:${req.ip}`).digest('hex');
      const result = await db.raw(`INSERT INTO request_limits(key,hits,reset_at) VALUES (?,1,now() + interval '15 minutes')
        ON CONFLICT (key) DO UPDATE SET hits = CASE WHEN request_limits.reset_at <= now() THEN 1 ELSE request_limits.hits+1 END,
        reset_at = CASE WHEN request_limits.reset_at <= now() THEN now()+interval '15 minutes' ELSE request_limits.reset_at END RETURNING hits`, [key]);
      if (result.rows[0].hits > maximum) {
        const message = 'Too many attempts. Please wait 15 minutes and try again.';
        return req.path.startsWith('/api/') ? res.status(429).json({ error: message }) : res.status(429).render('message', { title: 'Please wait a moment', message });
      }
      next();
    } catch (error) { next(error); }
  };
}
module.exports = { hashPassword, checkPassword, encrypt, decrypt, totp, newMfaSecret, safeEqual, audit, requireRole, rateLimit };
