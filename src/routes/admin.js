const { requireRole, audit } = require('../security');
const { mountCRM, csvCell } = require('./crm');
const { reviewEntry } = require('../services');
const v = require('../validation');
const pitches = require('../pitches');
const content = require('../content');
const stories = require('../stories');
const allStaff = requireRole('admin', 'editor', 'viewer');
const editors = requireRole('admin', 'editor');
function mountAdmin(app, { db }) {
  mountCRM(app, { db });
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
  app.get('/admin/stories', allStaff, async (req, res) => {
    const [entries, rows] = await Promise.all([
      db('field_entries as e').join('initiatives as i', 'i.id', 'e.initiative_id').where({ 'e.status': 'approved', 'i.active': true }).select('e.id', 'i.name as initiative_name', 'e.occurred_on').orderBy('e.occurred_on', 'desc').limit(200),
      db('stories as s').join('field_entries as e', 'e.id', 's.entry_id').join('initiatives as i', 'i.id', 'e.initiative_id').select('s.id', 's.title', 's.status', 's.created_at', 'i.name as initiative_name').orderBy('s.created_at', 'desc').limit(200),
    ]);
    res.render('admin/stories', { title: 'Stories', entries, stories: rows });
  });
  app.post('/admin/stories', editors, async (req, res) => {
    await stories.createStory(db, req.user, req.body);
    res.redirect(303, '/admin/stories');
  });
  app.post('/admin/stories/:id/consents', editors, async (req, res) => {
    await stories.addStoryConsent(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/stories/${req.params.id}`);
  });
  app.get('/admin/stories/:id', allStaff, async (req, res) => {
    const id = v.uuid(req.params.id);
    const story = await db('stories as s').join('field_entries as e', 'e.id', 's.entry_id').join('initiatives as i', 'i.id', 'e.initiative_id').where('s.id', id).select('s.*', 'i.name as initiative_name').first();
    if (!story) return res.sendStatus(404);
    const consents = await db('story_consents').where({ story_id: id }).orderBy('consented_at');
    res.render('admin/story', { title: story.title, story, consents });
  });
  app.post('/admin/stories/:id/approve', editors, async (req, res) => {
    await stories.approveStory(db, req.user, req.params.id);
    res.redirect(303, `/admin/stories/${req.params.id}`);
  });
  app.post('/admin/stories/:id/reject', editors, async (req, res) => {
    await stories.rejectStory(db, req.user, req.params.id);
    res.redirect(303, `/admin/stories/${req.params.id}`);
  });
  app.post('/admin/story-consents/:id/withdraw', editors, async (req, res) => {
    const storyId = await stories.withdrawStoryConsent(db, req.user, req.params.id);
    res.redirect(303, `/admin/stories/${storyId}`);
  });
  app.post('/admin/entries/:id/review', editors, async (req, res) => { await reviewEntry(db, req.user, req.params.id, req.body.status, req.body.version, req.body.review_note); res.redirect(303, `/admin/entries/${req.params.id}`); });
  app.post('/admin/consents/:id/withdraw', editors, async (req, res) => {
    const id = v.uuid(req.params.id);
    const entryId = await db.transaction(async tx => {
      const consent = await tx('consents').where({ id }).forUpdate().first();
      if (!consent) return null;
      if (!consent.withdrawn_at) {
        await tx('consents').where({ id }).update({ withdrawn_at: tx.fn.now(), withdrawn_by: req.user.id });
        await audit(tx, req.user.id, 'consent.withdrawn', 'consent', id);
      }
      return consent.entry_id;
    });
    if (!entryId) return res.sendStatus(404);
    res.redirect(303, `/admin/entries/${entryId}`);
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
