const { requireRole, audit } = require('../security');
const { mountCRM, csvCell } = require('./crm');
const { mountContent } = require('./content');
const { reviewEntry, publicMapSites } = require('../services');
const { usdFor } = require('../external');
const v = require('../validation');
const pitches = require('../pitches');
const conflicts = require('../conflicts');
const content = require('../content');
const dashboard = require('../dashboard');
const { fieldMap } = require('../maps');
const allStaff = (req,res,next)=>req.user?next():res.redirect('/login');
const access=require('../access');
const { donationQuery }=require('../relationships');
const crm=require('../crm');
const pages=require('../admin-pages');
function mountAdmin(app, { db, external, storage }) {
  mountCRM(app, { db });
  mountContent(app, { db, storage });
  app.get('/admin', allStaff, async (req, res) => {
    // Live conditions (src/external.js): today's exchange rate and a field forecast for approved project sites.
    // Each call is capped by a timeout and falls back to the last good value or a short message.
    const sites = await publicMapSites(db);
    const [rate, weather] = await Promise.all([external.rate({ wait: true }), external.weather(sites)]);
    const stats = await dashboard.overview(db, req.user);
    res.render('admin/dashboard', { title: 'Staff workspace', stats, rate, weather });
  });
  app.get('/admin/review',pages.anyPermission('field.view','field.conflicts'),async(req,res)=>res.render('admin/review',await pages.reviewPage(db,req.user,req.query)));
  app.get('/admin/database-recovery', requireRole('admin'), (req, res) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
      .render('admin/database-recovery', { title: 'Database backup & restore' });
  });
  app.get('/admin/guide',pages.anyPermission('roadmap.view'),async(req,res)=>res.set('Referrer-Policy','no-referrer').render('admin/guide',await pages.guidePage(db,req.user)));
  app.get('/admin/entries',access.requirePermission('field.view'),async(req,res)=>res.render('admin/review',await pages.reviewPage(db,req.user,req.query)));
  async function entryPage(req, res, extra = {}, status = 200) {
    const id = v.uuid(req.params.id);
    const entry = await access.scopeEntries(db('field_entries as e'),req.user).join('initiatives as i', 'i.id', 'e.initiative_id').join('staff_users as u', 'u.id', 'e.recorded_by').where('e.id', id).select('e.*', 'i.name as initiative_name', 'u.display_name as author').first();
    if (!entry) return res.status(404).render('message', { title: 'Entry not found', message: 'This field entry doesn’t exist or isn’t shared with you.', back: '/admin/review' });
    res.status(status).render('admin/entry', { title: 'Review field entry', entry, mapEmbedUrl: fieldMap(entry), assets: await db('entry_assets').where('entry_id', id), consents: await db('consents').where('entry_id', id), reviewError: '', reviewNote: '', ...extra });
  }
  app.get('/admin/entries/:id', access.requirePermission('field.view'), (req, res) => entryPage(req, res));
  // Review problems (changed entry, photos still syncing, consent, missing reason) show on the entry itself,
  // keeping the typed note, instead of a separate error page.
  app.post('/admin/entries/:id/review', access.requirePermission('field.review'), async (req, res) => {
    try { await reviewEntry(db, req.user, req.params.id, req.body.status, req.body.version, req.body.review_note); }
    catch (error) { if (![400, 403, 404, 409].includes(error.status)) throw error; return entryPage(req, res, { reviewError: error.message, reviewNote: String(req.body.review_note || '').slice(0, 1000) }, error.status); }
    res.redirect(303, `/admin/entries/${req.params.id}`);
  });
  app.post('/admin/consents/:id/withdraw', access.requirePermission('field.consent'), async (req, res) => {
    const id = v.uuid(req.params.id);
    const consent = await db('consents').where({ id }).first();
    if (!consent) return res.sendStatus(404);
    await db.transaction(async tx => { const user=await access.current(tx,req.user);if(!access.can(user,'field.consent'))throw access.fail('Your access changed.');await tx('consents').where({ id }).update({ withdrawn_at: new Date(), withdrawn_by: req.user.id }); await audit(tx, req.user.id, 'consent.withdrawn', 'consent', id); });
    res.redirect(303, `/admin/entries/${consent.entry_id}`);
  });
  app.get('/admin/audit',requireRole('admin'),async(req,res)=>res.set('Referrer-Policy','no-referrer').render('admin/guide',await pages.guidePage(db,req.user)));
  // Sync conflicts (src/conflicts.js): compare the server's and the field's versions and choose one.
  app.get('/admin/conflicts',access.requirePermission('field.conflicts'),async(req,res)=>res.render('admin/review',await pages.reviewPage(db,req.user,{...req.query,status:'conflict'})));
  app.get('/admin/conflicts/:id', access.requirePermission('field.conflicts'), async (req, res) => {
    const record = await conflicts.getConflict(db, req.params.id);
    if (!record) return res.status(404).render('message', { title: 'Conflict not found', message: 'Choose a conflict from Sync conflicts.' });
    res.render('admin/conflict', { title: 'Compare versions', ...record });
  });
  app.post('/admin/conflicts/:id/resolve', access.requirePermission('field.review'), async (req, res) => {
    await conflicts.resolveConflict(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/conflicts/${req.params.id}`);
  });
  app.get('/admin/pitches', access.requirePermission('pitches.view'), async (req, res) => {
    const status = pitches.STATUSES.includes(req.query.status) ? req.query.status : null;
    res.render('admin/pitches', { title: 'Business pitches', status, statuses: pitches.STATUSES, stages: pitches.STAGES, counts: await pitches.pitchCounts(db), pitches: await pitches.listPitches(db, status) });
  });
  app.get('/admin/pitches/:id', access.requirePermission('pitches.view'), async (req, res) => {
    const id = v.uuid(req.params.id);
    const pitch = await db('business_pitches').where({ id }).first();
    if (!pitch) return res.status(404).render('message', { title: 'Pitch not found', message: 'Choose a pitch from the list.' });
    const reviewer = pitch.reviewed_by ? (await db('staff_users').where({ id: pitch.reviewed_by }).first())?.display_name : null;
    const rate = await external.rate({ wait: true });
    res.render('admin/pitch', { title: pitch.title, pitch, reviewer, content, statuses: pitches.STATUSES, stages: pitches.STAGES, costUsd: usdFor(pitch.startup_cost_sbd, rate) });
  });
  app.post('/admin/pitches/:id/review', access.requirePermission('pitches.edit'), async (req, res) => {
    await pitches.reviewPitch(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/pitches/${req.params.id}`);
  });
  // Online gifts recorded from Stripe (src/donations.js). Staff see amounts and donors, never card details.
  app.get('/admin/donations',access.requirePermission('donations.view'),async(req,res)=>res.render('admin/contacts',await pages.donorPage(db,req.user,req.query)));
  app.get('/admin/roadmap',access.requirePermission('roadmap.view'),async(req,res)=>res.set('Referrer-Policy','no-referrer').render('admin/guide',await pages.guidePage(db,req.user)));
}
module.exports = { mountAdmin, csvCell };
