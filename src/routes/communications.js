const { requireRole, rateLimit } = require('../security');
const communications = require('../communications');
const admin = requireRole('admin');
const { communicationSection } = require('../admin-navigation');
function mountCommunications(app, { db, config }) {
  const render = async (res, extra = {}, status = 200) => res.status(status).render('admin/communications', { title: 'Messages & alerts', communicationSection: communicationSection(res.locals.adminQuery?.section), ...await communications.settingsPage(db), error: '', notice: '', ...extra });
  const action = (operation, notice) => async (req, res) => {
    const section = req.path.endsWith('/settings') ? 'settings' : req.path.includes('/notifications/') ? 'delivery' : 'templates';
    res.locals.adminQuery = { section };
    try { await operation(req); await render(res, { notice }); }
    catch (error) { if (![400, 409].includes(error.status)) throw error; await render(res, { error: error.message }, error.status); }
  };
  app.get('/admin/communications', admin, (req, res) => render(res));
  app.post('/admin/communications/settings', admin, rateLimit(db, config, 'communication-settings', 30), action(req => communications.saveSettings(db, req.user, req.body, config), 'Settings saved. New alerts follow these settings; customer messages remain drafts.'));
  app.post('/admin/communications/templates/:type', admin, action(req => communications.saveTemplate(db, req.user, req.params.type, req.body), 'Template saved. New drafts use this wording.'));
  app.post('/admin/communications/notifications/:id/retry', admin, action(req => communications.retry(db, req.user, req.params.id), 'Alert queued for another delivery attempt.'));
}
module.exports = { mountCommunications };
