const { requireRole, audit } = require('../security');
const { mountCRM, csvCell } = require('./crm');
const { mountContent } = require('./content');
const { reviewEntry, publicMapSites } = require('../services');
const { usdFor } = require('../external');
const v = require('../validation');
const pitches = require('../pitches');
const conflicts = require('../conflicts');
const content = require('../content');
const allStaff = requireRole('admin', 'editor', 'viewer');
const editors = requireRole('admin', 'editor');
function mountAdmin(app, { db, external }) {
  mountCRM(app, { db });
  mountContent(app, { db });
  app.get('/admin', allStaff, async (req, res) => {
    // Live conditions (src/external.js): today's exchange rate and a field forecast for approved project sites.
    // Each call is capped by a timeout and falls back to the last good value or a short message.
    const sites = await publicMapSites(db);
    const [rate, weather] = await Promise.all([external.rate({ wait: true }), external.weather(sites)]);
    const [pending, contacts, approved, newPitches, gifts] = await Promise.all([
      db('field_entries').where('status', 'pending').count('* as count').first(),
      db('contacts').count('* as count').first(),
      db('field_entries').where('status', 'approved').count('* as count').first(),
      db('business_pitches').where('status', 'New').count('* as count').first(),
      db('donations').where('received_at', '>=', db.raw("now() - interval '30 days'")).select(db.raw('count(*)::int as count'), db.raw('coalesce(sum(amount_cents),0)::bigint as cents'), db.raw('bool_and(NOT livemode) as test_only')).first(),
    ]);
    res.render('admin/dashboard', { title: 'Staff workspace', counts: { pending: pending.count, contacts: contacts.count, approved: approved.count, pitches: newPitches.count }, gifts, rate, weather });
  });
  app.get('/admin/entries', allStaff, async (req, res) => {
    const entries = await db('field_entries as e').join('initiatives as i', 'i.id', 'e.initiative_id').join('staff_users as u', 'u.id', 'e.recorded_by').select('e.*', 'i.name as initiative_name', 'u.display_name as author').orderBy('e.created_at', 'desc').limit(200);
    res.render('admin/entries', { title: 'Field review', entries });
  });
  app.get('/admin/entries/:id', allStaff, async (req, res) => {
    const id = v.uuid(req.params.id);
    const entry = await db('field_entries as e').join('initiatives as i', 'i.id', 'e.initiative_id').join('staff_users as u', 'u.id', 'e.recorded_by').where('e.id', id).select('e.*', 'i.name as initiative_name', 'u.display_name as author').first();
    if (!entry) return res.sendStatus(404);
    res.render('admin/entry', { title: 'Review field entry', entry, assets: await db('entry_assets').where('entry_id', id), consents: await db('consents').where('entry_id', id) });
  });
  app.post('/admin/entries/:id/review', editors, async (req, res) => { await reviewEntry(db, req.user, req.params.id, req.body.status, req.body.version, req.body.review_note); res.redirect(303, `/admin/entries/${req.params.id}`); });
  app.post('/admin/consents/:id/withdraw', editors, async (req, res) => {
    const id = v.uuid(req.params.id);
    const consent = await db('consents').where({ id }).first();
    if (!consent) return res.sendStatus(404);
    await db.transaction(async tx => { await tx('consents').where({ id }).update({ withdrawn_at: new Date(), withdrawn_by: req.user.id }); await audit(tx, req.user.id, 'consent.withdrawn', 'consent', id); });
    res.redirect(303, `/admin/entries/${consent.entry_id}`);
  });
  app.get('/admin/audit', requireRole('admin'), async (req, res) => res.render('admin/audit', { title: 'Audit history', events: await db('audit_events as a').leftJoin('staff_users as u', 'u.id', 'a.actor_id').select('a.*', 'u.display_name as actor').orderBy('a.created_at', 'desc').limit(200) }));
  // Sync conflicts (src/conflicts.js): compare the server's and the field's versions and choose one.
  app.get('/admin/conflicts', allStaff, async (req, res) => res.render('admin/conflicts', { title: 'Sync conflicts', conflicts: await conflicts.listConflicts(db) }));
  app.get('/admin/conflicts/:id', allStaff, async (req, res) => {
    const record = await conflicts.getConflict(db, req.params.id);
    if (!record) return res.status(404).render('message', { title: 'Conflict not found', message: 'Choose a conflict from Sync conflicts.' });
    res.render('admin/conflict', { title: 'Compare versions', ...record });
  });
  app.post('/admin/conflicts/:id/resolve', editors, async (req, res) => {
    await conflicts.resolveConflict(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/conflicts/${req.params.id}`);
  });
  app.get('/admin/pitches', allStaff, async (req, res) => {
    const status = pitches.STATUSES.includes(req.query.status) ? req.query.status : null;
    res.render('admin/pitches', { title: 'Business pitches', status, statuses: pitches.STATUSES, stages: pitches.STAGES, counts: await pitches.pitchCounts(db), pitches: await pitches.listPitches(db, status) });
  });
  app.get('/admin/pitches/:id', allStaff, async (req, res) => {
    const id = v.uuid(req.params.id);
    const pitch = await db('business_pitches').where({ id }).first();
    if (!pitch) return res.status(404).render('message', { title: 'Pitch not found', message: 'Choose a pitch from the list.' });
    const reviewer = pitch.reviewed_by ? (await db('staff_users').where({ id: pitch.reviewed_by }).first())?.display_name : null;
    const rate = await external.rate({ wait: true });
    res.render('admin/pitch', { title: pitch.title, pitch, reviewer, content, statuses: pitches.STATUSES, stages: pitches.STAGES, costUsd: usdFor(pitch.startup_cost_sbd, rate) });
  });
  app.post('/admin/pitches/:id/review', editors, async (req, res) => {
    await pitches.reviewPitch(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/pitches/${req.params.id}`);
  });
  // Online gifts recorded from Stripe (src/donations.js). Staff see amounts and donors, never card details.
  app.get('/admin/donations', allStaff, async (req, res) => {
    const gifts = await db('donations as d').leftJoin('contacts as c', 'c.id', 'd.contact_id').select('d.*', 'c.id as contact').orderBy('d.received_at', 'desc').limit(200);
    const totals = await db('donations').groupBy('livemode', 'frequency').select('livemode', 'frequency', db.raw('count(*)::int as count'), db.raw('sum(amount_cents)::bigint as cents'));
    res.render('admin/donations', { title: 'Donations', gifts, totals });
  });
  app.get('/admin/roadmap', allStaff, (req, res) => res.render('admin/roadmap', { title: 'Team feature roadmap' }));
}
module.exports = { mountAdmin, csvCell };
