// Staff content management (/admin/content): drafts, review, publishing and version history.
// Rules live in src/publishing.js; these handlers only read the request and render.
const { requireRole } = require('../security');
const { publicPhotos } = require('../services');
const publishing = require('../publishing');
const v = require('../validation');
const content = require('../content');
const access=require('../access');
const allStaff=access.requirePermission('content.view');
const editors=access.requirePermission('content.edit');
const publishers=access.requirePermission('content.publish');

function mountContent(app, { db }) {
  // Everything the editor page needs, for a saved item or one that has not been edited yet.
  async function editorView(req, { item = null, kind, key, label, values = null, errors = {}, status = 200, res }) {
    const record = item ? await publishing.getContent(db, item.id) : null;
    const startFrom = values || record?.latest?.fields || await publishing.defaultsFor(db, kind, key);
    res.status(status).render('admin/content-edit', {
      title: `Edit · ${label}`, kind, key, label, record, values: startFrom, errors,
      notice: status === 200 ? (req.query.saved ? 'Draft saved.' : req.query.restored ? 'Restored as a new draft. Check it, then send it for review.' : null) : null,
      section: kind === 'page' ? publishing.PAGE_SECTIONS[key] : null,
      photos: kind === 'story' ? await publicPhotos(db) : [],
      storyConsents: record?.item.kind === 'story' ? await db('story_consents').where({ content_item_id: record.item.id }).orderBy('consented_at', 'desc') : [],
      pillars: content.pillars, labels: publishing.KIND_LABELS, states: publishing.STATE_LABELS,
      publicPath: record ? publishing.publicPathFor(record.item) : kind === 'page' ? publishing.PAGE_SECTIONS[key]?.path : null,
    });
  }
  // Saves a draft and returns to the editor; invalid fields re-show the form with the typed values.
  async function save(req, res, target, view) {
    try {
      const { itemId } = await publishing.saveDraft(db, req.user, target, req.body);
      res.redirect(303, `/admin/content/${itemId}?saved=1`);
    } catch (error) {
      if (!error.fieldErrors) throw error;
      const { fields } = publishing.readFields(view.kind, view.key, req.body);
      const values = { ...fields };
      ['heading', 'lead', 'summary', 'description', 'title', 'body', 'consent_note'].forEach(name => { if (typeof req.body[name] === 'string') values[name] = req.body[name].slice(0, 6000); });
      await editorView(req, { ...view, values, errors: error.fieldErrors, status: 400, res });
    }
  }

  app.get('/admin/content', allStaff, async (req, res) => {
    res.render('admin/content', { title: 'Site content', ...(await publishing.listContent(db)), states: publishing.STATE_LABELS });
  });
  app.get('/admin/content/page/:key/edit', allStaff, async (req, res) => {
    const section = publishing.PAGE_SECTIONS[req.params.key];
    if (!section) return res.status(404).render('message', { title: 'Section not found', message: 'Choose a page section from Site content.' });
    const item = await db('content_items').where({ kind: 'page', key: req.params.key }).first();
    if (item) return res.redirect(303, `/admin/content/${item.id}`);
    await editorView(req, { kind: 'page', key: req.params.key, label: section.label, res });
  });
  app.get('/admin/content/business/:slug/edit', allStaff, async (req, res) => {
    const business = await db('initiatives').where({ slug: req.params.slug, kind: 'business' }).first();
    if (!business) return res.status(404).render('message', { title: 'Business not found', message: 'Choose a business from Site content.' });
    const item = await db('content_items').where({ kind: 'business', key: business.slug }).first();
    if (item) return res.redirect(303, `/admin/content/${item.id}`);
    await editorView(req, { kind: 'business', key: business.slug, label: business.name, res });
  });
  app.get('/admin/content/stories/new', editors, async (req, res) => editorView(req, { kind: 'story', key: null, label: 'New story', res }));

  app.post('/admin/content/page/:key', editors, (req, res) => {
    const section = publishing.PAGE_SECTIONS[req.params.key];
    if (!section) return res.status(404).render('message', { title: 'Section not found', message: 'Choose a page section from Site content.' });
    return save(req, res, { kind: 'page', key: req.params.key }, { kind: 'page', key: req.params.key, label: section.label });
  });
  app.post('/admin/content/business/:slug', editors, async (req, res) => {
    const business = await db('initiatives').where({ slug: req.params.slug, kind: 'business' }).first();
    if (!business) return res.status(404).render('message', { title: 'Business not found', message: 'Choose a business from Site content.' });
    return save(req, res, { kind: 'business', key: business.slug }, { kind: 'business', key: business.slug, label: business.name });
  });
  app.post('/admin/content/stories', editors, (req, res) => save(req, res, { kind: 'story' }, { kind: 'story', key: null, label: 'New story' }));

  app.get('/admin/content/:id', allStaff, async (req, res) => {
    const record = await publishing.getContent(db, v.uuid(req.params.id));
    if (!record) return res.status(404).render('message', { title: 'Content not found', message: 'Choose an item from Site content.' });
    await editorView(req, { item: record.item, kind: record.item.kind, key: record.item.key, label: record.item.label, res });
  });
  app.post('/admin/content/:id', editors, async (req, res) => {
    const item = await db('content_items').where({ id: v.uuid(req.params.id) }).first();
    if (!item) return res.status(404).render('message', { title: 'Content not found', message: 'Choose an item from Site content.' });
    return save(req, res, { itemId: item.id }, { item, kind: item.kind, key: item.key, label: item.label });
  });
  app.post('/admin/content/:id/story-consents', editors, async (req, res) => {
    await publishing.addStoryConsent(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/content/${req.params.id}`);
  });
  app.post('/admin/story-consents/:id/withdraw', editors, async (req, res) => {
    const consent = await db('story_consents').where({ id: v.uuid(req.params.id) }).first();
    if (!consent) return res.sendStatus(404);
    await publishing.withdrawStoryConsent(db, req.user, consent.id);
    res.redirect(303, `/admin/content/${consent.content_item_id}`);
  });
  app.get('/admin/content/:id/versions/:number', allStaff, async (req, res) => {
    const record = await publishing.getContent(db, v.uuid(req.params.id));
    const revision = record?.revisions.find(r => r.number === Number.parseInt(req.params.number, 10));
    if (!revision) return res.status(404).render('message', { title: 'Version not found', message: 'Choose a version from the history.' });
    res.render('admin/content-version', { title: `${record.item.label} · version ${revision.number}`, record, revision, states: publishing.STATE_LABELS, pillars: content.pillars, publicPath: publishing.publicPathFor(record.item) });
  });

  const step = action => async (req, res) => {
    await publishing.changeState(db, req.user, req.params.id, req.body, action);
    res.redirect(303, `/admin/content/${req.params.id}`);
  };
  app.post('/admin/content/:id/submit', editors, step('submit'));
  app.post('/admin/content/:id/send-back', publishers, step('send_back'));
  app.post('/admin/content/:id/publish', publishers, step('publish'));
  app.post('/admin/content/:id/unpublish', publishers, async (req, res) => {
    await publishing.unpublish(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/content/${req.params.id}`);
  });
  app.post('/admin/content/:id/restore', editors, async (req, res) => {
    await publishing.restore(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/content/${req.params.id}?restored=1`);
  });
}
module.exports = { mountContent };
