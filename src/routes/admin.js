const { requireRole, audit } = require('../security');
const { mountCRM, csvCell } = require('./crm');
const { mountContent } = require('./content');
const { reviewEntry } = require('../services');
const { usdFor } = require('../external');
const v = require('../validation');
const pitches = require('../pitches');
const conflicts = require('../conflicts');
const content = require('../content');
const dashboard = require('../dashboard');
const { fieldMap } = require('../maps');
const allStaff = (req, res, next) => (req.user ? next() : res.redirect('/login'));
const access = require('../access');
const { donationQuery } = require('../relationships');
const crm = require('../crm');
const pages = require('../admin-pages');
function mountAdmin(app, { db, config, external, storage }) {
  mountCRM(app, { db });
  mountContent(app, { db, storage });
  app.get('/admin', allStaff, async (req, res) => {
    const stats = await dashboard.overview(db, req.user);
    res.render('admin/dashboard', { title: 'Staff workspace', stats });
  });
  app.post('/admin/readiness', requireRole('admin'), async (req, res) => {
    await require('../readiness').save(db, req.user, req.body);
    res.redirect(303, '/admin/settings#readiness');
  });
  app.get('/admin/review', pages.anyPermission('field.view', 'field.conflicts'), async (req, res) =>
    res.render('admin/review', await pages.reviewPage(db, req.user, req.query)),
  );
  app.get('/admin/guide', pages.anyPermission('roadmap.view'), (req, res) => res.redirect(303, req.user.role === 'admin' ? '/admin/settings' : '/admin/help'));
  app.get('/admin/help', pages.anyPermission('roadmap.view'), async (req, res) =>
    res
      .set('Referrer-Policy', 'no-referrer')
      .render('admin/help', { title: 'Help' }),
  );
  app.get('/admin/settings', pages.anyPermission('content.edit', 'roadmap.view'), async (req, res) =>
    res.set('Referrer-Policy', 'no-referrer').render('admin/settings', {
      ...await pages.guidePage(db, req.user), title: 'Settings',
      readiness: req.user.role === 'admin' ? await require('../readiness').page(db, req.user, config) : null,
    }),
  );
  app.get('/admin/handoff', requireRole('admin'), (req, res) => res.render('admin/handoff', { title: 'Handoff to SRCA' }));
  app.get('/admin/handoff/guide', requireRole('admin'), (req, res) =>
    res.type('text/markdown').attachment('SRCA-Handoff.md').sendFile(require('node:path').join(__dirname, '../../docs/HANDOFF.md')));
  app.get('/admin/entries', access.requirePermission('field.view'), async (req, res) =>
    res.render('admin/review', await pages.reviewPage(db, req.user, req.query)),
  );
  async function entryPage(req, res, extra = {}, status = 200) {
    const id = v.uuid(req.params.id);
    const entry = await access
      .scopeEntries(db('field_entries as e'), req.user)
      .join('initiatives as i', 'i.id', 'e.initiative_id')
      .join('staff_users as u', 'u.id', 'e.recorded_by')
      .where('e.id', id)
      .select('e.*', 'i.name as initiative_name', 'u.display_name as author')
      .first();
    if (!entry)
      return res
        .status(404)
        .render('message', {
          title: 'Entry not found',
          message: 'This field entry doesn’t exist or isn’t shared with you.',
          back: '/admin/review',
        });
    res
      .status(status)
      .render('admin/entry', {
        title: 'Review field entry',
        entry,
        mapEmbedUrl: fieldMap(entry),
        assets: await db('entry_assets').where('entry_id', id),
        consents: await db('consents').where('entry_id', id),
        history: await db('field_entry_history').where({ entry_id: id }).orderBy('version', 'desc'),
        reviewError: '',
        reviewNote: '',
        ...extra,
      });
  }
  app.get('/admin/entries/:id', access.requirePermission('field.view'), (req, res) => entryPage(req, res));
  // Review problems (changed entry, photos still syncing, consent, missing reason) show on the entry itself,
  // keeping the typed note, instead of a separate error page.
  app.post('/admin/entries/:id/review', access.requirePermission('field.review'), async (req, res) => {
    try {
      await reviewEntry(db, req.user, req.params.id, req.body.status, req.body.version, req.body.review_note);
    } catch (error) {
      if (![400, 403, 404, 409].includes(error.status)) throw error;
      return entryPage(
        req,
        res,
        { reviewError: error.message, reviewNote: String(req.body.review_note || '').slice(0, 1000) },
        error.status,
      );
    }
    res.redirect(303, `/admin/entries/${req.params.id}`);
  });
  app.post('/admin/consents/:id/withdraw', access.requirePermission('field.consent'), async (req, res) => {
    const id = v.uuid(req.params.id);
    const consent = await db('consents').where({ id }).first();
    if (!consent) return res.sendStatus(404);
    await db.transaction(async (tx) => {
      const user = await access.current(tx, req.user);
      if (!access.can(user, 'field.consent')) throw access.fail('Your access changed.');
      await tx('consents').where({ id }).update({ withdrawn_at: new Date(), withdrawn_by: req.user.id });
      await audit(tx, req.user.id, 'consent.withdrawn', 'consent', id);
    });
    res.redirect(303, `/admin/entries/${consent.entry_id}`);
  });
  app.get('/admin/audit', requireRole('admin'), async (req, res) =>
    res.redirect(303, '/admin/settings#audit'),
  );
  // Sync conflicts (src/conflicts.js): compare the server's and the field's versions and choose one.
  app.get('/admin/conflicts', access.requirePermission('field.conflicts'), async (req, res) =>
    res.render('admin/review', await pages.reviewPage(db, req.user, { ...req.query, status: 'conflict' })),
  );
  app.get('/admin/conflicts/:id', access.requirePermission('field.conflicts'), async (req, res) => {
    const record = await conflicts.getConflict(db, req.params.id);
    if (!record)
      return res
        .status(404)
        .render('message', {
          title: 'Conflict not found',
          message: 'Choose a conflict from Sync conflicts.',
        });
    res.render('admin/conflict', { title: 'Compare versions', ...record });
  });
  app.post('/admin/conflicts/:id/resolve', access.requirePermission('field.review'), async (req, res) => {
    await conflicts.resolveConflict(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/conflicts/${req.params.id}`);
  });
  app.get('/admin/pitches', access.requirePermission('pitches.view'), async (req, res) => {
    const status = pitches.STATUSES.includes(req.query.status) ? req.query.status : null;
    const search = v.text(req.query.q || '', 'search', 200, false);
    res.render('admin/pitches', {
      title: 'Business pitches',
      status,
      statuses: pitches.STATUSES,
      stages: pitches.STAGES,
      counts: await pitches.pitchCounts(db),
      q: search, pitches: await pitches.listPitches(db, status, search),
    });
  });
  app.get('/admin/pitches/:id', access.requirePermission('pitches.view'), async (req, res) => {
    const id = v.uuid(req.params.id);
    const pitch = await db('business_pitches').where({ id }).first();
    if (!pitch)
      return res
        .status(404)
        .render('message', { title: 'Pitch not found', message: 'Choose a pitch from the list.' });
    const reviewer = pitch.reviewed_by
      ? (await db('staff_users').where({ id: pitch.reviewed_by }).first())?.display_name
      : null;
    const rate = await external.rate({ wait: true });
    res.render('admin/pitch', {
      title: pitch.title,
      pitch,
      reviewer,
      content,
      statuses: pitches.STATUSES,
      stages: pitches.STAGES,
      costUsd: usdFor(pitch.startup_cost_sbd, rate),
    });
  });
  app.post('/admin/pitches/:id/review', access.requirePermission('pitches.edit'), async (req, res) => {
    await pitches.reviewPitch(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/pitches/${req.params.id}`);
  });
  // Online gifts recorded from Stripe (src/donations.js). Staff see amounts and donors, never card details.
  app.get('/admin/donations', pages.anyPermission('donors.view', 'donations.view'), async (req, res) =>
    res.render('admin/contacts', await pages.donorPage(db, req.user, req.query)),
  );
  app.get('/admin/roadmap', access.requirePermission('roadmap.view'), async (req, res) =>
    res.redirect(303, '/admin/help'),
  );
}
module.exports = { mountAdmin, csvCell };
