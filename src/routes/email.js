// Email settings and delivery log (admin only): /admin/communications/email. See src/email-outbox.js.
const { requireRole, rateLimit } = require('../security');
const emailOutbox = require('../email-outbox');

function mountEmail(app, { db, config, mailer }) {
  const admin = requireRole('admin');
  const render = async (res, extra = {}, status = 200) => res.status(status).render('admin/email', { title: 'Email acknowledgements', ...await emailOutbox.page(db, mailer), notice: '', error: '', ...extra });
  const action = (operation, notice) => async (req, res) => {
    try { await operation(req); await render(res, { notice }); }
    catch (error) { if (![400, 409].includes(error.status)) throw error; await render(res, { error: error.message }, error.status); }
  };
  app.get('/admin/communications/email', admin, (req, res) => render(res));
  app.post('/admin/communications/email', admin, rateLimit(db, config, 'email-settings', 30), action(req => emailOutbox.save(db, req.user, req.body, mailer), 'Email settings saved.'));
  app.post('/admin/communications/email/test', admin, rateLimit(db, config, 'email-test', 5), action(req => emailOutbox.test(db, req.user, mailer), 'Test email queued to your address. It is sent within about 15 seconds.'));
  app.post('/admin/communications/email/:id/retry', admin, action(req => emailOutbox.retry(db, req.user, req.params.id), 'Email queued for another attempt.'));
}
module.exports = { mountEmail };
