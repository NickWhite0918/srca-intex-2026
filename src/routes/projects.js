// Site content → Projects and businesses (src/projects.js). Viewing needs content.view, adding and editing
// content.edit, deleting Admin. Expected problems (bad input, has history) show on the same page.
const access = require('../access');
const { requireRole } = require('../security');
const projects = require('../projects');
const v = require('../validation');

function mountProjects(app, { db }) {
  const viewers = access.requirePermission('content.view'),
    editors = access.requirePermission('content.edit');
  const shared = { pillarNames: projects.PILLAR_NAMES, kinds: projects.KINDS };
  const listPage = async (req, res, extra = {}, status = 200) =>
    res
      .status(status)
      .render('admin/projects', {
        title: 'Projects and businesses',
        projects: await projects.list(db),
        notice: ['saved', 'added', 'deleted'].includes(req.query.done) ? req.query.done : '',
        error: '',
        ...shared,
        ...extra,
      });
  const formPage = async (res, project, extra = {}, status = 200) => {
    const profile =
      project.id && project.kind === 'business'
        ? await db('content_items')
            .where({ initiative_id: project.id, kind: 'business' })
            .whereNotNull('published_revision_id')
            .first('id')
        : null;
    return res
      .status(status)
      .render('admin/project-form', {
        title: project.id ? `Edit ${project.name}` : 'Add a project or business',
        project,
        profile,
        error: '',
        ...shared,
        ...extra,
      });
  };
  const blank = {
    id: '',
    name: '',
    kind: 'project',
    pillar_id: 'education',
    summary: '',
    locality: '',
    public_latitude: '',
    public_longitude: '',
    is_demo: false,
    active: true,
  };
  const fromBody = (body, id = '') => ({
    ...blank,
    ...body,
    id,
    is_demo: body.is_demo === 'yes',
    active: body.active === 'yes',
  });

  app.get('/admin/projects', viewers, (req, res) => listPage(req, res));
  app.get('/admin/projects/new', editors, (req, res) => formPage(res, blank));
  app.post('/admin/projects', editors, async (req, res) => {
    try {
      await projects.create(db, req.user, req.body);
      res.redirect(303, '/admin/projects?done=added');
    } catch (error) {
      if (error.status !== 400) throw error;
      await formPage(res, fromBody(req.body), { error: error.message }, 400);
    }
  });
  app.get('/admin/projects/:id/edit', editors, async (req, res) =>
    formPage(res, await projects.get(db, req.params.id)),
  );
  app.post('/admin/projects/:id', editors, async (req, res) => {
    const id = v.uuid(req.params.id);
    try {
      await projects.update(db, req.user, id, req.body);
      res.redirect(303, '/admin/projects?done=saved');
    } catch (error) {
      if (error.status !== 400) throw error;
      const current = await projects.get(db, id);
      await formPage(res, { ...fromBody(req.body, id), slug: current.slug }, { error: error.message }, 400);
    }
  });
  app.post('/admin/projects/:id/delete', requireRole('admin'), async (req, res) => {
    try {
      await projects.remove(db, req.user, req.params.id);
      res.redirect(303, '/admin/projects?done=deleted');
    } catch (error) {
      if (![403, 409].includes(error.status)) throw error;
      await listPage(req, res, { error: error.message }, error.status);
    }
  });
}
module.exports = { mountProjects };
