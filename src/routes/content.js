// Staff content management (/admin/content): drafts, review, publishing and version history.
// Rules live in src/publishing.js; these handlers only read the request and render.
const express = require('express');
const { requireRole } = require('../security');
const { publicPhotos } = require('../services');
const publishing = require('../publishing');
const { createSitePhotos, readAdjustments } = require('../site-photos');
const v = require('../validation');
const content = require('../content');
const access=require('../access');
const { contentSection } = require('../admin-navigation');
const allStaff=access.requirePermission('content.view');
const editors=access.requirePermission('content.edit');
const publishers=access.requirePermission('content.publish');

function mountContent(app, { db, storage }) {
  const sitePhotos = createSitePhotos(storage);
  // Keeps the compact layout used inside the on-page edit panel (edit mode) across redirects.
  const keep = (res, url) => res.locals.embed ? `${url}${url.includes('?') ? '&' : '?'}embed=1` : url;

  // Edit mode: editors and admins switch it in Site content, then edit parts of public pages in place.
  app.post('/admin/edit-mode', editors, (req, res) => {
    req.session.editMode = !req.session.editMode;
    const back = typeof req.body.return_to === 'string' && /^\/(?!\/)[^\s]*$/.test(req.body.return_to) ? req.body.return_to : '/';
    res.redirect(303, back);
  });
  // Opens the editor for one part of a page (data-edit="kind:key" in the public views).
  app.get('/admin/content/open', editors, async (req, res) => {
    const [kind, key] = String(req.query.target || '').split(':');
    if (!['page', 'photo', 'business', 'story'].includes(kind) || !/^[a-z0-9-]{1,80}$/.test(key || '')) return res.status(404).render('message', { title: 'Content not found', message: 'Choose a part of the page to edit.' });
    const item = await db('content_items').where({ kind, key }).first();
    res.locals.embed = true;
    if (item) return res.redirect(303, keep(res, `/admin/content/${item.id}`));
    if (kind === 'story') return res.status(404).render('message', { title: 'Story not found', message: 'Choose a story from Site content.' });
    res.redirect(303, keep(res, `/admin/content/${kind}/${key}/edit`));
  });
  // Everything the editor page needs, for a saved item or one that has not been edited yet.
  async function editorView(req, { item = null, kind, key, label, values = null, errors = {}, status = 200, res }) {
    if(kind==='page'&&publishing.PAGE_SECTIONS[key]?.adminOnly&&req.user.role!=='admin')throw access.fail('Only Admin can edit staff-interface wording.');
    const record = item ? await publishing.getContent(db, item.id, req.user) : null;
    const startFrom = values || record?.latest?.fields || await publishing.defaultsFor(db, kind, key);
    res.status(status).render('admin/content-edit', {
      title: `Edit · ${label}`, kind, key, label, record, values: startFrom, errors,
      notice: status === 200 ? (req.query.published ? 'Saved and published. It’s live now.' : req.query.saved ? 'Draft saved.' : req.query.restored ? 'Restored as a new draft. Check it, then send it for review.' : null) : null,
      section: kind === 'page' ? publishing.PAGE_SECTIONS[key] : null,
      slot: kind === 'photo' ? publishing.PHOTO_SLOTS[key] : null,
      photos: kind === 'story' ? await publicPhotos(db) : [],
      approvedEntries: kind==='story'&&access.can(req.user,'field.all')?await db('field_entries as e').join('initiatives as i','i.id','e.initiative_id').where({'e.status':'approved','i.active':true}).select('e.id','e.occurred_on','i.name').orderBy('e.occurred_on','desc').limit(200):[],
      storyConsents: record?.item.kind === 'story' ? await db('story_consents').where({ content_item_id: record.item.id }).orderBy('consented_at', 'desc') : [],
      pillars: content.pillars, labels: publishing.KIND_LABELS, states: publishing.STATE_LABELS,
      publicPath: record ? publishing.publicPathFor(record.item) : kind === 'page' ? publishing.PAGE_SECTIONS[key]?.path : kind === 'photo' ? publishing.PHOTO_SLOTS[key]?.path : null,
    });
  }
  // Saves a draft and returns to the editor; invalid fields re-show the form with the typed values.
  async function save(req, res, target, view) {
    try {
      const { itemId, number } = await publishing.saveDraft(db, req.user, target, req.body);
      if (req.body.publish_now === 'yes') return publishNow(req, res, itemId, number);
      res.redirect(303, keep(res, `/admin/content/${itemId}?saved=1`));
    } catch (error) {
      if (!error.fieldErrors) throw error;
      const { fields } = publishing.readFields(view.kind, view.key, req.body);
      const values = { ...fields };
      Object.keys(req.body).forEach(name => { if (/^[a-z0-9_]{1,40}$/.test(name) && !['_csrf', 'version', 'publish_now', 'change_note'].includes(name) && typeof req.body[name] === 'string') values[name] = req.body[name].slice(0, 6000); });
      await editorView(req, { ...view, values, errors: error.fieldErrors, status: 400, res });
    }
  }

  // "Save and publish now" (admins only): publishes the version just saved, skipping review. Audited as such.
  async function publishNow(req, res, itemId, number) {
    const item = await db('content_items').where({ id: itemId }).first();
    await publishing.changeState(db, req.user, itemId, { version: item.version, number }, 'publish_direct');
    res.redirect(303, keep(res, `/admin/content/${itemId}?published=1`));
  }

  app.get('/admin/content', allStaff, async (req, res) => {
    const data = await publishing.listContent(db, req.user);
    const section = contentSection(req.query.section);
    res.render('admin/content', { title: 'Site content', contentSection: section, ...data, ...require('../content-list').contentList(data, section, req.query), states: publishing.STATE_LABELS });
  });
  app.get('/admin/content/page/:key/edit', allStaff, async (req, res) => {
    const section = publishing.PAGE_SECTIONS[req.params.key];
    if (!section) return res.status(404).render('message', { title: 'Section not found', message: 'Choose a page section from Site content.' });
    const item = await db('content_items').where({ kind: 'page', key: req.params.key }).first();
    if (item) return res.redirect(303, keep(res, `/admin/content/${item.id}`));
    await editorView(req, { kind: 'page', key: req.params.key, label: section.label, res });
  });
  app.get('/admin/content/business/:slug/edit', allStaff, async (req, res) => {
    const business = await db('initiatives').where({ slug: req.params.slug, kind: 'business' }).first();
    if (!business) return res.status(404).render('message', { title: 'Business not found', message: 'Choose a business from Site content.' });
    const item = await db('content_items').where({ kind: 'business', key: business.slug }).first();
    if (item) return res.redirect(303, keep(res, `/admin/content/${item.id}`));
    await editorView(req, { kind: 'business', key: business.slug, label: business.name, res });
  });
  app.get('/admin/content/photo/:key/edit', allStaff, async (req, res) => {
    const slot = publishing.PHOTO_SLOTS[req.params.key];
    if (!slot) return res.status(404).render('message', { title: 'Photo not found', message: 'Choose a page photo from Site content.' });
    const item = await db('content_items').where({ kind: 'photo', key: slot.key }).first();
    if (item) return res.redirect(303, keep(res, `/admin/content/${item.id}`));
    await editorView(req, { kind: 'photo', key: slot.key, label: slot.label, res });
  });
  // Page photos (src/site-photos.js). A new upload keeps its original; any save (with or without a new file)
  // crops the original on the server using the focus point and zoom from the editor, and saves a draft.
  // JSON is used for uploads sent by public/content-photo.js; plain form posts re-render on errors.
  async function savePhoto(req, res, slot, { upload = null, body, json }) {
    const item = await db('content_items').where({ kind: 'photo', key: slot.key }).first();
    const latest = item ? await db('content_revisions').where({ item_id: item.id }).orderBy('number', 'desc').first() : null;
    let sourceKey, objectKey;
    try {
      sourceKey = upload ? await sitePhotos.storeOriginal(upload) : (latest?.fields.source_key ?? '');
      objectKey = await sitePhotos.render(slot, sourceKey, readAdjustments(body));
    } catch {
      const message = upload ? 'That file isn’t a photo we can read. Use a JPEG, PNG or WebP image.' : 'We couldn’t prepare the photo. Please try again.';
      return json ? res.status(400).json({ error: message }) : res.status(400).render('message', { title: 'Photo not saved', message });
    }
    try {
      const { itemId, number } = await publishing.saveDraft(db, req.user, item ? { itemId: item.id } : { kind: 'photo', key: slot.key }, body, { objectKey, sourceKey });
      let target = `/admin/content/${itemId}?saved=1`;
      if (body.publish_now === 'yes') {
        const saved = await db('content_items').where({ id: itemId }).first();
        await publishing.changeState(db, req.user, itemId, { version: saved.version, number }, 'publish_direct');
        target = `/admin/content/${itemId}?published=1`;
      }
      return json ? res.json({ redirect: keep(res, target) }) : res.redirect(303, keep(res, target));
    } catch (error) {
      if (!error.status) console.error(JSON.stringify({ event: 'content.photo_save_failed', slot: slot.key, message: error.message }));
      if (json) return res.status(error.status || 500).json({ error: error.status ? error.message : 'We couldn’t save the photo. Please try again.' });
      if (!error.fieldErrors) throw error;
      return editorView(req, { item, kind: 'photo', key: slot.key, label: slot.label, values: { ...(latest?.fields || {}), ...readAdjustments(body), alt: String(body.alt || '').slice(0, 300) }, errors: error.fieldErrors, status: 400, res });
    }
  }
  app.post('/admin/content/photo/:key/upload', editors, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '12mb' }), async (req, res) => {
    const slot = publishing.PHOTO_SLOTS[req.params.key];
    if (!slot) return res.status(404).json({ error: 'Choose a page photo from Site content.' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Choose a JPEG, PNG or WebP photo of up to 12 MB.' });
    return savePhoto(req, res, slot, { upload: req.body, body: req.query, json: true });
  });
  // The full original of a photo version, for the editor's adjustment preview (staff only).
  app.get('/admin/content/photo-original/:id', allStaff, async (req, res) => {
    const revision = await db('content_revisions as r').join('content_items as c', 'c.id', 'r.item_id').where({ 'r.id': v.uuid(req.params.id), 'c.kind': 'photo' }).select('r.fields', 'c.key').first();
    const slot = revision && publishing.PHOTO_SLOTS[revision.key];
    if (!slot) return res.sendStatus(404);
    res.type('webp').set('Cache-Control', 'no-store').send(await sitePhotos.original(slot, revision.fields.source_key));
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
  app.post('/admin/content/photo/:key', editors, (req, res) => {
    const slot = publishing.PHOTO_SLOTS[req.params.key];
    if (!slot) return res.status(404).render('message', { title: 'Photo not found', message: 'Choose a page photo from Site content.' });
    return savePhoto(req, res, slot, { body: req.body, json: false });
  });
  app.post('/admin/content/stories', editors, (req, res) => save(req, res, { kind: 'story' }, { kind: 'story', key: null, label: 'New story' }));

  app.get('/admin/content/:id', allStaff, async (req, res) => {
    const record = await publishing.getContent(db, v.uuid(req.params.id), req.user);
    if (!record) return res.status(404).render('message', { title: 'Content not found', message: 'Choose an item from Site content.' });
    await editorView(req, { item: record.item, kind: record.item.kind, key: record.item.key, label: record.item.label, res });
  });
  app.post('/admin/content/:id', editors, async (req, res) => {
    const item = await db('content_items').where({ id: v.uuid(req.params.id) }).first();
    if (!item) return res.status(404).render('message', { title: 'Content not found', message: 'Choose an item from Site content.' });
    if (item.kind === 'photo') return savePhoto(req, res, publishing.PHOTO_SLOTS[item.key], { body: req.body, json: false });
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
    const record = await publishing.getContent(db, v.uuid(req.params.id), req.user);
    const revision = record?.revisions.find(r => r.number === Number.parseInt(req.params.number, 10));
    if (!revision) return res.status(404).render('message', { title: 'Version not found', message: 'Choose a version from the history.' });
    const fieldLabels = record.item.kind === 'page' ? Object.fromEntries(publishing.PAGE_SECTIONS[record.item.key].fields.map(f => [f.name, f.label])) : {};
    res.render('admin/content-version', { title: `${record.item.label} · version ${revision.number}`, record, revision, fieldLabels, states: publishing.STATE_LABELS, pillars: content.pillars, publicPath: publishing.publicPathFor(record.item) });
  });

  const step = action => async (req, res) => {
    await publishing.changeState(db, req.user, req.params.id, req.body, action);
    res.redirect(303, keep(res, `/admin/content/${req.params.id}`));
  };
  app.post('/admin/content/:id/submit', editors, step('submit'));
  app.post('/admin/content/:id/send-back', publishers, step('send_back'));
  app.post('/admin/content/:id/publish', publishers, step('publish'));
  app.post('/admin/content/:id/unpublish', publishers, async (req, res) => {
    await publishing.unpublish(db, req.user, req.params.id, req.body);
    res.redirect(303, keep(res, `/admin/content/${req.params.id}`));
  });
  app.post('/admin/content/:id/restore', editors, async (req, res) => {
    await publishing.restore(db, req.user, req.params.id, req.body);
    res.redirect(303, keep(res, `/admin/content/${req.params.id}?restored=1`));
  });
}
module.exports = { mountContent };
