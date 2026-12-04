const { requireRole, rateLimit } = require('../security');
const staff = require('../staff');
const roles = require('../roles');
const { CATALOG } = require('../access');
const pages=require('../admin-pages');
const admin = requireRole('admin');
const regenerate = req => new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
function mountStaff(app, { db, config, emergency }) {
  app.post('/admin/test-login/enable', admin, rateLimit(db, config, 'test-login-enable', 5), async (req, res) => {
    try {
      if (req.body.confirm !== 'yes') throw Object.assign(Error('Confirm full live Admin access without MFA.'), { status: 400 });
      if (req.body.password !== req.body.confirm_password) throw Object.assign(Error('The test passwords do not match.'), { status: 400 });
      await require('../test-login').enable(db, { password: req.body.password }, req.user);
      res.redirect(303, '/admin/team?test=enabled#shared-test-login');
    } catch (error) {
      if (![400, 403].includes(error.status) && !/12–200|permanent MFA administrator/.test(error.message)) throw error;
      await manage(res, { error: error.message, testLoginOpen: true }, error.status || 400);
    }
  });
  app.post('/admin/test-login/disable', admin, async (req, res) => {
    await require('../test-login').disable(db, req.user);
    res.redirect(303, req.user.login_name === 'test' ? '/login' : '/admin/team');
  });
  async function manage(res, values = {}, status = 200) {
    res.set('Referrer-Policy','no-referrer').status(status).render('admin/team', { ...await pages.teamPage(db,res.locals.user), inviteOpen: status>=400 && res.locals.path.startsWith('/admin/staff/invitations'), ...values });
  }
  async function handle(res, action, values = {}) {
    try { await action(); }
    catch (error) { if (![400, 403, 409].includes(error.status)) throw error; await manage(res, { ...values, error: error.message }, error.status); }
  }
  const notices = new Map([
    ['yes', 'Staff access updated. Changed accounts must sign in again.'],
    ['deleted', 'Staff account deleted. Its work and history are preserved.'],
    ['purged', 'Archived account permanently removed. Historical work retains a Former staff member attribution.'],
    ['restored', 'Staff account restored as disabled. Review its access before enabling sign-in.'],
  ]);
  app.get('/admin/team',pages.anyPermission('crm.contact'),(req,res)=>manage(res,{inviteOpen:req.query.invite==='yes',notice:notices.get(req.query.saved)||''}));
  app.get('/admin/staff',admin,(req,res)=>manage(res,{inviteOpen:req.query.section==='invitations'}));
  app.post('/admin/staff/invitations', admin, rateLimit(db, config, 'staff-invite', 30), (req, res) => handle(res, async () => {
    const created = await staff.invite(db, req.user, req.body);
    await manage(res, { created: await require('../staff-mail').invitation(db,config,req.user,created) });
  }, { input: { display_name: req.body.display_name, email: req.body.email, role: req.body.role } }));
  app.post('/admin/staff/invitations/:id/replace', admin, rateLimit(db, config, 'staff-invite', 30), (req, res) => handle(res, async () => {
    const created = await staff.invite(db, req.user, req.body, req.params.id);
    await manage(res, { created: await require('../staff-mail').invitation(db,config,req.user,created) });
  }));
  app.post('/admin/staff/invitations/:id/revoke', admin, (req, res) => handle(res, async () => {
    await staff.revoke(db, req.user, req.params.id, req.body.version);
    await manage(res, { notice: 'Invitation revoked. Its link can no longer be used.' });
  }));
  app.post('/admin/staff/:id/review', admin, (req, res) => handle(res, async () => {
    const detail = await staff.accessTarget(db, req.params.id, req.body);
    res.render('admin/staff-confirm', { title: 'Confirm staff access', ...detail, catalog: CATALOG });
  }));
  app.post('/admin/staff/:id/access', admin, (req, res) => handle(res, async () => {
    if (req.body.confirm !== 'yes') throw Object.assign(new Error('Review and confirm the access change before saving.'), { status: 400 });
    await staff.changeAccess(db, req.user, req.params.id, req.body, emergency);
    res.redirect(303, '/admin/team?saved=yes#people');
  }));
  app.get('/admin/staff/:id/delete', admin, (req, res) => handle(res, async () => {
    const target = await staff.deletionTarget(db, req.user, req.params.id);
    if (target.deleted_at) return res.redirect(303, '/admin/team#deleted-accounts');
    res.render('admin/staff-delete', { title: 'Delete staff account', target });
  }));
  app.post('/admin/staff/:id/delete', admin, (req, res) => handle(res, async () => {
    await staff.changeDeletion(db, req.user, req.params.id, req.body, true, emergency);
    res.redirect(303, '/admin/team?saved=deleted#people');
  }));
  app.get('/admin/staff/:id/purge',admin,(req,res)=>handle(res,async()=>{
    const target=await staff.deletionTarget(db,req.user,req.params.id);
    if(!target.deleted_at)return res.redirect(303,'/admin/team#people');
    res.render('admin/staff-purge',{title:'Permanently remove archived account',target});
  }));
  app.post('/admin/staff/:id/purge',admin,(req,res)=>handle(res,async()=>{
    await staff.purgeAccount(db,req.user,req.params.id,req.body,emergency);
    res.redirect(303,'/admin/team?saved=purged#people');
  }));
  app.post('/admin/staff/:id/restore', admin, (req, res) => handle(res, async () => {
    await staff.changeDeletion(db, req.user, req.params.id, req.body, false, emergency);
    res.redirect(303, '/admin/team?saved=restored#people');
  }));
  const invitationHeaders = (req, res, next) => { res.set('Referrer-Policy', 'no-referrer'); next(); };
  // Password resets: an admin creates the link; the person opens it in their own browser.
  app.post('/admin/staff/:id/password-reset', admin, rateLimit(db, config, 'staff-reset', 30), (req, res) => handle(res, async () => {
    const created = await staff.createReset(db, req.user, req.params.id, req.body, emergency);
    await manage(res, { resetCreated: { ...created, url: `${config.origin}/staff/reset#${created.token}` } });
  }));
  app.get('/staff/reset', invitationHeaders, (req, res) => {
    if (req.user) return res.render('message', { title: 'Use a private window', message: 'Open this password reset link in a private browser window, or sign out first.' });
    res.render('staff-reset-open', { title: 'Reset your password' });
  });
  app.post('/staff/reset/open', invitationHeaders, rateLimit(db, config, 'staff-reset-open', 30), async (req, res) => {
    if (req.user) return res.redirect('/admin');
    const reset = await staff.lookupReset(db, req.body.token);
    res.render('staff-reset', { title: 'Choose a new password', reset, token: req.body.token, error: '' });
  });
  app.post('/staff/reset', invitationHeaders, rateLimit(db, config, 'staff-reset-open', 30), async (req, res) => {
    if (req.user) return res.redirect('/admin');
    let result;
    try { result = await staff.completeReset(db, req.body.token, req.body.password, req.body.confirm_password); }
    catch (error) {
      if (error.status !== 400) throw error;
      const reset = await staff.lookupReset(db, req.body.token);
      return res.status(400).render('staff-reset', { title: 'Choose a new password', reset, token: req.body.token, error: error.message });
    }
    // Like accepting an invitation: only a pending login. The authenticator code (or new enrollment) is still required.
    await regenerate(req);
    req.session.pendingUserId = result.id;
    req.session.pendingAuthVersion = result.authVersion;
    req.session.pendingSince = Date.now();
    res.redirect(303, '/login/mfa');
  });
  app.get('/staff/accept', invitationHeaders, (req, res) => {
    if (req.user) return res.render('message', { title: 'Use a private window', message: 'Open this invitation in a private browser window, or sign out first. Each person needs their own account and authenticator.' });
    res.render('staff-invitation', { title: 'Open your staff invitation' });
  });
  app.post('/staff/invitation', invitationHeaders, rateLimit(db, config, 'staff-accept', 30), async (req, res) => {
    if (req.user) return res.redirect('/admin');
    const invitation = await staff.lookupInvitation(db, req.body.token);
    res.render('staff-setup', { title: 'Set up your staff account', invitation, token: req.body.token, error: '' });
  });
  app.post('/staff/accept', invitationHeaders, rateLimit(db, config, 'staff-accept', 30), async (req, res) => {
    if (req.user) return res.redirect('/admin');
    let id;
    try { id = await staff.accept(db, req.body.token, req.body.password, req.body.confirm_password); }
    catch (error) {
      if (error.status !== 400) throw error;
      const invitation = await staff.lookupInvitation(db, req.body.token);
      return res.status(400).render('staff-setup', { title: 'Set up your staff account', invitation, token: req.body.token, error: error.message });
    }
    // Password setup establishes only a pending login. Existing TOTP enrollment must finish.
    await regenerate(req);
    req.session.pendingUserId = id;
    req.session.pendingAuthVersion = 1;
    req.session.pendingSince = Date.now();
    res.redirect(303, '/login/mfa');
  });
}
module.exports = { mountStaff };
