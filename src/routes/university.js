// University project board: staff pages (crm.view to see, crm.edit to change) and the public board.
const access = require('../access');
const uni = require('../university');
const v = require('../validation');

function mountUniversity(app, { db }) {
  const viewers = access.requirePermission('crm.view'), editors = access.requirePermission('crm.edit');
  const recordAccess = (kind, write) => async (req, res, next) => {
    let query = kind === 'application' ? db('application as a').where('a.id', v.uuid(req.params.id))
      : db('university_project as p').join('application as a', 'a.application_key', 'p.application_key').where('p.id', v.uuid(req.params.id));
    const row = await query.join('inquiries as q', 'q.inquiry_key', 'a.inquiry_key').first('q.contact_id');
    if (!row) throw access.fail('Record not found or not shared with you.', 404);
    await access.contactAccess(db, req.user, row.contact_id, write);
    next();
  };
  const initiatives = () => db('initiatives').where({ active: true }).select('id', 'name', 'kind', 'is_demo').orderBy('name');
  // Expected problems (invalid input, already decided) re-show the page the person was using with the message.
  const inline = render => action => async (req, res) => {
    try { await action(req, res); } catch (error) { if (![400, 409].includes(error.status)) throw error; await render(req, res, { error: error.message, values: req.body }, error.status); }
  };

  // Public board: open problems only, each with an Apply link to the contact form.
  app.get('/university-projects', async (req, res) => res.render('university-board', { title: 'University project board', opportunities: await uni.openOpportunities(db) }));

  app.get('/admin/university', viewers, async (req, res) => {
    const tab = ['applications', 'projects'].includes(req.query.tab) ? req.query.tab : 'opportunities';
    const status = ['submitted', 'reviewing', 'accepted', 'declined'].includes(req.query.status) ? req.query.status : '';
    res.render('admin/university', { title: 'University projects', tab, status,
      opportunities: tab === 'opportunities' ? await uni.allOpportunities(db) : [],
      applications: tab === 'applications' ? await uni.applications(db, { status }, req.user) : [],
      projects: tab === 'projects' ? await uni.projects(db, req.user) : [] });
  });
  const opportunityForm = async (req, res, extra = {}, status = 200) => {
    const row = req.params.id ? await uni.opportunity(db, req.params.id) : { board_status: 'draft' };
    res.status(status).render('admin/university-opportunity', { title: req.params.id ? 'Edit opportunity' : 'New opportunity', row: { ...row, ...(extra.values || {}) }, initiatives: await initiatives(), error: extra.error || '' });
  };
  app.get('/admin/university/opportunities/new', editors, (req, res) => opportunityForm(req, res));
  app.get('/admin/university/opportunities/:id/edit', editors, (req, res) => opportunityForm(req, res));
  app.post('/admin/university/opportunities', editors, inline(opportunityForm)(async (req, res) => { await uni.saveOpportunity(db, req.user, null, req.body); res.redirect(303, '/admin/university'); }));
  app.post('/admin/university/opportunities/:id', editors, inline(opportunityForm)(async (req, res) => { await uni.saveOpportunity(db, req.user, req.params.id, req.body); res.redirect(303, '/admin/university'); }));

  const applicationPage = async (req, res, extra = {}, status = 200) => res.status(status).render('admin/university-application', { title: 'University application', ...await uni.applicationDetail(db, req.params.id), rubric: uni.RUBRIC, error: extra.error || '', values: extra.values || null });
  app.get('/admin/university/applications/:id', viewers, recordAccess('application', false), (req, res) => applicationPage(req, res));
  app.post('/admin/university/applications/:id/score', editors, recordAccess('application', true), inline(applicationPage)(async (req, res) => { await uni.score(db, req.user, req.params.id, req.body); res.redirect(303, `/admin/university/applications/${v.uuid(req.params.id)}`); }));
  app.post('/admin/university/applications/:id/decision', editors, recordAccess('application', true), inline(applicationPage)(async (req, res) => {
    const project = await uni.decide(db, req.user, req.params.id, req.body);
    res.redirect(303, project ? `/admin/university/projects/${project}` : `/admin/university/applications/${v.uuid(req.params.id)}`);
  }));

  const projectPage = async (req, res, extra = {}, status = 200) => res.status(status).render('admin/university-project', { title: 'University project', ...await uni.projectDetail(db, req.params.id), error: extra.error || '', values: extra.values || {} });
  app.get('/admin/university/projects/:id', viewers, recordAccess('project', false), (req, res) => projectPage(req, res));
  const back = req => `/admin/university/projects/${v.uuid(req.params.id)}`;
  app.post('/admin/university/projects/:id/milestones', editors, recordAccess('project', true), inline(projectPage)(async (req, res) => { await uni.addMilestone(db, req.user, req.params.id, req.body); res.redirect(303, back(req)); }));
  app.post('/admin/university/projects/:id/milestones/:milestoneId/done', editors, recordAccess('project', true), inline(projectPage)(async (req, res) => { await uni.completeMilestone(db, req.user, req.params.id, req.params.milestoneId); res.redirect(303, back(req)); }));
  app.post('/admin/university/projects/:id/reports', editors, recordAccess('project', true), inline(projectPage)(async (req, res) => { await uni.addReport(db, req.user, req.params.id, req.body); res.redirect(303, back(req)); }));
}
module.exports = { mountUniversity };
