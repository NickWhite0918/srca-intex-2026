const { requireRole, audit } = require('../security');
const { mountCRM, csvCell } = require('./crm');
const { mountContent } = require('./content');
const { reviewEntry, publicMapSites } = require('../services');
const { usdFor } = require('../external');
const v = require('../validation');
const pitches = require('../pitches');
const conflicts = require('../conflicts');
const content = require('../content');
const { fieldMap } = require('../maps');
const allStaff = (req,res,next)=>req.user?next():res.redirect('/login');
const access=require('../access');
const { donationQuery }=require('../relationships');
const crm=require('../crm');
function mountAdmin(app, { db, external, storage }) {
  mountCRM(app, { db });
  mountContent(app, { db, storage });
  app.get('/admin', allStaff, async (req, res) => {
    // Live conditions (src/external.js): today's exchange rate and a field forecast for approved project sites.
    // Each call is capped by a timeout and falls back to the last good value or a short message.
    const sites = await publicMapSites(db);
    const [rate, weather] = await Promise.all([external.rate({ wait: true }), external.weather(sites)]);
    const [pending, contacts, approved, newPitches, gifts] = await Promise.all([
      access.can(req.user,'field.view')?access.scopeEntries(db('field_entries as e'),req.user).where('e.status','pending').count('* as count').first():{count:null},
      access.can(req.user,'crm.view')?crm.filtered(db,{archive:'active'},req.user).count('* as count').first():{count:null},
      access.can(req.user,'field.view')?access.scopeEntries(db('field_entries as e'),req.user).where('e.status','approved').count('* as count').first():{count:null},
      access.can(req.user,'pitches.view')?db('business_pitches').where('status','New').count('* as count').first():{count:null},
      access.can(req.user,'donations.view')?donationQuery(db,req.user).where('received_at', '>=', db.raw("now() - interval '30 days'")).select(db.raw('count(*)::int as count'), db.raw('coalesce(sum(amount_cents),0)::bigint as cents'), db.raw('bool_and(NOT livemode) as test_only')).first():null,
    ]);
    res.render('admin/dashboard', { title: 'Staff workspace', counts: { pending: pending.count, contacts: contacts.count, approved: approved.count, pitches: newPitches.count }, gifts, rate, weather });
  });
  app.get('/admin/entries', access.requirePermission('field.view'), async (req, res) => {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : null;
    const query = access.scopeEntries(db('field_entries as e'),req.user);
    if (status) query.where('e.status', status);
    const entries = await query.join('initiatives as i', 'i.id', 'e.initiative_id').join('staff_users as u', 'u.id', 'e.recorded_by').select('e.*', 'i.name as initiative_name', 'u.display_name as author').orderBy('e.created_at', 'desc').limit(200);
    res.render('admin/entries', { title: 'Field review', entries, status });
  });
  app.get('/admin/entries/:id', access.requirePermission('field.view'), async (req, res) => {
    const id = v.uuid(req.params.id);
    const entry = await access.scopeEntries(db('field_entries as e'),req.user).join('initiatives as i', 'i.id', 'e.initiative_id').join('staff_users as u', 'u.id', 'e.recorded_by').where('e.id', id).select('e.*', 'i.name as initiative_name', 'u.display_name as author').first();
    if (!entry) return res.sendStatus(404);
    res.render('admin/entry', { title: 'Review field entry', entry, mapEmbedUrl: fieldMap(entry), assets: await db('entry_assets').where('entry_id', id), consents: await db('consents').where('entry_id', id) });
  });
  app.post('/admin/entries/:id/review', access.requirePermission('field.review'), async (req, res) => { await reviewEntry(db, req.user, req.params.id, req.body.status, req.body.version, req.body.review_note); res.redirect(303, `/admin/entries/${req.params.id}`); });
  app.post('/admin/consents/:id/withdraw', access.requirePermission('field.consent'), async (req, res) => {
    const id = v.uuid(req.params.id);
    const consent = await db('consents').where({ id }).first();
    if (!consent) return res.sendStatus(404);
    await db.transaction(async tx => { const user=await access.current(tx,req.user);if(!access.can(user,'field.consent'))throw access.fail('Your access changed.');await tx('consents').where({ id }).update({ withdrawn_at: new Date(), withdrawn_by: req.user.id }); await audit(tx, req.user.id, 'consent.withdrawn', 'consent', id); });
    res.redirect(303, `/admin/entries/${consent.entry_id}`);
  });
  app.get('/admin/audit', requireRole('admin'), async (req, res) => res.render('admin/audit', { title: 'Audit history', events: await db('audit_events as a').leftJoin('staff_users as u', 'u.id', 'a.actor_id').select('a.*', 'u.display_name as actor').orderBy('a.created_at', 'desc').limit(200) }));
  // Sync conflicts (src/conflicts.js): compare the server's and the field's versions and choose one.
  app.get('/admin/conflicts', access.requirePermission('field.conflicts'), async (req, res) => res.render('admin/conflicts', { title: 'Sync conflicts', conflicts: await conflicts.listConflicts(db) }));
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
  app.get('/admin/donations', access.requirePermission('donations.view'), async (req, res) => {
    const gifts = await donationQuery(db,req.user).leftJoin('contacts as c', 'c.id', 'd.contact_id').select('d.*', 'c.id as contact').orderBy('d.received_at', 'desc').limit(200);
    const totals = await donationQuery(db,req.user).groupBy('livemode', 'frequency').select('livemode', 'frequency', db.raw('count(*)::int as count'), db.raw('sum(amount_cents)::bigint as cents'));
    res.render('admin/donations', { title: 'Donations', gifts, totals });
  });
  app.get('/admin/roadmap', access.requirePermission('roadmap.view'), (req, res) => res.render('admin/roadmap', { title: 'Team feature roadmap' }));
}
module.exports = { mountAdmin, csvCell };
