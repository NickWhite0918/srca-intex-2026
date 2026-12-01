const { requireRole, audit } = require('../security');
const { mountCRM, csvCell } = require('./crm');
const { mountContent } = require('./content');
const { reviewEntry } = require('../services');
const v = require('../validation');
const pitches = require('../pitches');
const content = require('../content');
const allStaff = requireRole('admin', 'editor', 'viewer');
const editors = requireRole('admin', 'editor');
function mountAdmin(app, { db }) {
  mountCRM(app, { db });
  mountContent(app, { db });
  app.get('/admin', allStaff, async (req, res) => {
    const [pending, contacts, approved, newPitches] = await Promise.all([
      db('field_entries').where('status', 'pending').count('* as count').first(),
      db('contacts').count('* as count').first(),
      db('field_entries').where('status', 'approved').count('* as count').first(),
      db('business_pitches').where('status', 'New').count('* as count').first(),
    ]);
    res.render('admin/dashboard', { title: 'Staff workspace', counts: { pending: pending.count, contacts: contacts.count, approved: approved.count, pitches: newPitches.count } });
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
  app.get('/admin/conflicts', allStaff, async (req, res) => {
    const conflicts = await db('sync_conflicts as c').join('field_entries as e', 'e.id', 'c.entry_id').select('c.*', 'e.note as current_note', 'e.version as current_version', 'e.occurred_on as current_date', 'e.people_served as current_people').orderBy('c.received_at', 'desc').limit(100);
    res.render('admin/conflicts', { title: 'Sync conflicts', conflicts });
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
    res.render('admin/pitch', { title: pitch.title, pitch, reviewer, content, statuses: pitches.STATUSES, stages: pitches.STAGES });
  });
  app.post('/admin/pitches/:id/review', editors, async (req, res) => {
    await pitches.reviewPitch(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/pitches/${req.params.id}`);
  });
  app.get('/admin/roadmap', allStaff, (req, res) => res.render('admin/roadmap', { title: 'Team feature roadmap' }));
}
module.exports = { mountAdmin, csvCell };
