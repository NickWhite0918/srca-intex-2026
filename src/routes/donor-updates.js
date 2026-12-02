// Staff pages for donor updates (src/donor-updates.js). Drafting and editing need crm.contact (people who
// write to donors); approving for external use needs content.publish.
const access = require('../access');
const updates = require('../donor-updates');
const v = require('../validation');

function mountDonorUpdates(app, { db }) {
  const writers = access.requirePermission('crm.contact'), approvers = access.requirePermission('content.publish');
  const lastMonth = () => {
    const now = new Date(), first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)), last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return { period_start: first.toISOString().slice(0, 10), period_end: last.toISOString().slice(0, 10), pillar: '' };
  };
  const listPage = async (res, values, error = '', status = 200) => res.status(status).render('admin/donor-updates', { title: 'Donor updates', updates: await updates.list(db), values, error, pillarNames: updates.PILLAR_NAMES });
  const detailPage = async (req, res, extra = {}, status = 200) => {
    const data = await updates.detail(db, req.params.id);
    res.status(status).render('admin/donor-update', { title: data.update.title, ...data, pillarNames: updates.PILLAR_NAMES, ...extra });
  };
  const inline = (render, keep) => action => async (req, res) => {
    try { await action(req, res); } catch (error) { if (![400, 409].includes(error.status)) throw error; await render(req, res, { error: error.message, ...keep(req) }, error.status); }
  };
  app.get('/admin/updates', writers, async (req, res) => listPage(res, lastMonth()));
  app.post('/admin/updates', writers, async (req, res) => {
    try { res.redirect(303, `/admin/updates/${await updates.create(db, req.user, req.body)}`); }
    catch (error) { if (error.status !== 400) throw error; await listPage(res, { period_start: req.body.period_start, period_end: req.body.period_end, pillar: req.body.pillar || '' }, error.message, 400); }
  });
  app.get('/admin/updates/:id', writers, async (req, res) => detailPage(req, res));
  const keepText = req => ({ draft: { title: String(req.body.title || '').slice(0, 160), body: String(req.body.body || '').slice(0, 8000) } });
  app.post('/admin/updates/:id', writers, inline(detailPage, keepText)(async (req, res) => {
    await updates.save(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/updates/${v.uuid(req.params.id)}?saved=1`);
  }));
  app.post('/admin/updates/:id/approve', approvers, inline(detailPage, () => ({}))(async (req, res) => {
    await updates.approve(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/updates/${v.uuid(req.params.id)}`);
  }));
}
module.exports = { mountDonorUpdates };
