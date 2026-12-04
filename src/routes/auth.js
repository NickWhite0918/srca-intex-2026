const QRCode = require('qrcode');
const {
  checkPassword,
  hashPassword,
  encrypt,
  decrypt,
  totp,
  newMfaSecret,
  audit,
  rateLimit,
} = require('../security');
const staff = require('../staff');
const fieldDevices = require('../field-devices');
const testLogin = require('../test-login');
const regenerate = (req) =>
  new Promise((resolve, reject) => req.session.regenerate((error) => (error ? reject(error) : resolve())));
function mountAuth(app, { db, config }) {
  const dummyHash = hashPassword('non-account-placeholder-for-timing-only');
  app.get('/login', (req, res) =>
    req.user && req.query.next !== 'field'
      ? res.redirect('/admin')
      : res.render('login', {
          title: 'Staff sign in',
          error: null,
          next: req.query.next === 'field' ? 'field' : '',
        }),
  );
  app.post('/login', rateLimit(db, config, 'login', 20), async (req, res) => {
    const email = String(req.body.email || '')
      .trim()
      .toLowerCase();
    const password = String(req.body.password || '').slice(0, 200);
    const user = await db('staff_users').where({ active: true }).where(q =>
      q.where({ email }).orWhere({ login_name: email })).first();
    const valid = await checkPassword(password, user?.password_hash || (await dummyHash));
    if (!valid || !user || (testLogin.isTestAccount(user) && !testLogin.available(user)) || (user.locked_until && new Date(user.locked_until) > new Date())) {
      // Do not extend an existing lock each time someone retries. Expired locks start a fresh attempt window.
      if (user)
        await db('staff_users')
          .where({ id: user.id })
          .where((q) => q.whereNull('locked_until').orWhere('locked_until', '<=', db.fn.now()))
          .update({
            failed_attempts: db.raw('CASE WHEN locked_until IS NOT NULL THEN 1 ELSE failed_attempts + 1 END'),
            locked_until: db.raw(
              "CASE WHEN locked_until IS NULL AND failed_attempts >= 9 THEN now() + interval '15 minutes' ELSE NULL END",
            ),
          });
      return res
        .status(401)
        .render('login', {
          title: 'Staff sign in',
          error:
            'Sign-in failed. Check your details, or wait 15 minutes if this account is temporarily locked.',
        });
    }
    await regenerate(req);
    if (testLogin.available(user)) {
      // Only the operator-provisioned, unexpired test account takes this path.
      // A request parameter cannot enable it. Never issue 30-day field credentials here.
      await db.transaction(async tx => {
        const current = await tx('staff_users').where({ id: user.id }).forUpdate().first();
        if (!testLogin.available(current) || current.auth_version !== user.auth_version)
          throw Object.assign(Error('Test access changed. Sign in again.'), { status: 401 });
        await tx('staff_users').where({ id: user.id }).update({ failed_attempts: 0, locked_until: null });
        await audit(tx, user.id, 'staff.test_password_login', 'staff', user.id);
      });
      req.session.userId = user.id;
      req.session.authVersion = user.auth_version;
      req.session.cookie.maxAge = Math.min(8 * 3600000, new Date(user.test_login_until).getTime() - Date.now());
      await fieldDevices.forget(db, req, res, config);
      return res.redirect(req.body.next === 'field' ? '/field/' : '/admin');
    }
    req.session.pendingUserId = user.id;
    req.session.pendingAuthVersion = user.auth_version;
    req.session.pendingSince = Date.now();
    req.session.rememberField = req.body.remember_field === 'yes';
    req.session.returnToField = req.body.next === 'field';
    res.redirect('/login/mfa');
  });
  async function pending(req, res, next) {
    if (!req.session.pendingUserId || Date.now() - req.session.pendingSince > 5 * 60000)
      return res.redirect('/login');
    req.pendingUser = await db('staff_users').where({ id: req.session.pendingUserId, active: true }).first();
    if (!req.pendingUser || req.pendingUser.auth_version !== (req.session.pendingAuthVersion || 1))
      return res.redirect('/login');
    next();
  }
  async function renderMfa(req, res, error = null, status = 200) {
    let qr = null,
      secret = null;
    if (!req.pendingUser.mfa_secret) {
      req.session.enrollment ||= encrypt(newMfaSecret(), config.encryptionKey);
      secret = decrypt(req.session.enrollment, config.encryptionKey);
      qr = await QRCode.toDataURL(totp(req.pendingUser.email, secret).toString(), { width: 220, margin: 1 });
    }
    return res
      .status(status)
      .render('mfa', { title: qr ? 'Set up your authenticator' : 'Verify your sign-in', qr, secret, error });
  }
  app.get('/login/mfa', pending, (req, res) => renderMfa(req, res));
  app.post('/login/mfa', rateLimit(db, config, 'mfa', 20), pending, async (req, res) => {
    const token = String(req.body.token || '');
    if (!req.pendingUser.mfa_secret && !req.session.enrollment) return res.redirect('/login/mfa');
    const secret = decrypt(req.pendingUser.mfa_secret || req.session.enrollment, config.encryptionKey);
    const delta = /^\d{6}$/.test(token)
      ? totp(req.pendingUser.email, secret).validate({ token, window: 1 })
      : null;
    const counter = Math.floor(Date.now() / 30000) + (delta || 0);
    const ok =
      delta !== null &&
      (await db.transaction(async (tx) => {
        const current = await tx('staff_users').where({ id: req.pendingUser.id }).forUpdate().first();
        if (current.mfa_secret && decrypt(current.mfa_secret, config.encryptionKey) !== secret) return false;
        if (
          !current.active ||
          current.auth_version !== req.pendingUser.auth_version ||
          (current.mfa_last_counter !== null && counter <= Number(current.mfa_last_counter))
        )
          return false;
        await tx('staff_users')
          .where({ id: current.id })
          .update({
            mfa_secret: encrypt(secret, config.encryptionKey),
            mfa_last_counter: counter,
            failed_attempts: 0,
            locked_until: null,
          });
        await audit(tx, current.id, 'staff.login', 'staff', current.id);
        return true;
      }));
    if (!ok) {
      req.session.mfaAttempts = (req.session.mfaAttempts || 0) + 1;
      if (req.session.mfaAttempts >= 5) {
        await regenerate(req);
        return res.redirect('/login');
      }
      return renderMfa(
        req,
        res,
        'That code was invalid or already used. Wait for a new code and try again.',
        401,
      );
    }
    const rememberField = req.session.rememberField,
      returnToField = req.session.returnToField;
    const id = req.pendingUser.id;
    const authVersion = req.pendingUser.auth_version;
    await regenerate(req);
    req.session.userId = id;
    req.session.authVersion = authVersion;
    if (rememberField) await fieldDevices.issue(db, req, res, config, req.pendingUser);
    else await fieldDevices.forget(db, req, res, config);
    res.redirect(returnToField ? '/field/' : '/admin');
  });
  // Forgot your password? Email + authenticator code, then a new password (src/staff.js verifySelfReset).
  // The verified step lives in the session for 10 minutes only; finishing signs the person in and ends other sessions.
  const forgot = (res, values = {}, status = 200) =>
    res
      .status(status)
      .render('login-forgot', { title: 'Reset your password', error: '', email: '', ...values });
  app.get('/login/forgot', (req, res) => (req.user ? res.redirect('/admin') : forgot(res)));
  app.post('/login/forgot', rateLimit(db, config, 'forgot', 10), async (req, res) => {
    if (req.user) return res.redirect('/admin');
    let verified;
    try {
      verified = await staff.verifySelfReset(db, config.encryptionKey, req.body);
    } catch (error) {
      if (error.status !== 400) throw error;
      return forgot(res, { error: error.message, email: String(req.body.email || '').slice(0, 254) }, 400);
    }
    await regenerate(req);
    req.session.selfReset = { ...verified, at: Date.now() };
    res.redirect(303, '/login/forgot/new');
  });
  const selfResetPending = (req, res, next) => {
    const pending = req.session.selfReset;
    if (!pending || Date.now() - pending.at > 10 * 60000) {
      delete req.session.selfReset;
      return res.redirect('/login/forgot');
    }
    next();
  };
  const choose = (req, res, error = '', status = 200) =>
    res
      .status(status)
      .render('login-forgot-new', {
        title: 'Choose a new password',
        name: req.session.selfReset.name,
        error,
      });
  app.get('/login/forgot/new', selfResetPending, (req, res) => choose(req, res));
  app.post(
    '/login/forgot/new',
    rateLimit(db, config, 'forgot-new', 20),
    selfResetPending,
    async (req, res) => {
      let result;
      try {
        result = await staff.completeSelfReset(
          db,
          req.session.selfReset,
          req.body.password,
          req.body.confirm_password,
        );
      } catch (error) {
        if (error.status !== 400) throw error;
        return choose(req, res, error.message, 400);
      }
      await regenerate(req);
      req.session.userId = result.id;
      req.session.authVersion = result.authVersion;
      res.redirect(303, '/admin');
    },
  );
  app.post('/logout', async (req, res) => {
    await fieldDevices.forget(db, req, res, config);
    await new Promise((resolve, reject) =>
      req.session.destroy((error) => (error ? reject(error) : resolve())),
    );
    res.clearCookie('srca.sid', { httpOnly: true, secure: config.production, sameSite: 'lax' });
    res.redirect('/login');
  });
}
module.exports = { mountAuth };
