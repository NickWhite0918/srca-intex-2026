const { randomUUID } = require('node:crypto');
const { requireRole, audit } = require('../security');
const { reviewEntry } = require('../services');
const v = require('../validation');
const allStaff = requireRole('admin', 'editor', 'viewer');
const editors = requireRole('admin', 'editor');
function csvCell(value) {
  let text = String(value ?? '');
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
function mountAdmin(app, { db }) {
  app.get('/admin', allStaff, async (req, res) => {
    const [pending, contacts, approved] = await Promise.all([
      db('field_entries').where('status', 'pending').count('* as count').first(),
      db('contacts').count('* as count').first(),
      db('field_entries').where('status', 'approved').count('* as count').first(),
    ]);
    res.render('admin/dashboard', { title: 'Staff workspace', counts: { pending: pending.count, contacts: contacts.count, approved: approved.count } });
  });
  app.get('/admin/contacts', allStaff, async (req, res) => {
    let query = db('contacts as c').leftJoin('staff_users as u', 'u.id', 'c.owner_id').select('c.*', 'u.display_name as owner_name');
    if (v.types.includes(req.query.type)) query = query.where('c.type', req.query.type);
    if (['New','Contacted','In conversation','Partner/Donor','Closed'].includes(req.query.status)) query = query.where('c.status', req.query.status);
    if (v.pillars.includes(req.query.pillar)) query = query.whereExists(db('inquiries as iq').join('inquiry_pillars as ip', 'ip.inquiry_id', 'iq.id').whereRaw('iq.contact_id = c.id').where('ip.pillar_id', req.query.pillar));
    if (req.query.owner) query = query.where('c.owner_id', v.uuid(req.query.owner));
    res.render('admin/contacts', { title: 'Contacts & inquiries', contacts: await query.orderBy('c.created_at', 'desc').limit(200), filters: req.query, staff: await db('staff_users').where({ active: true }).select('id', 'display_name') });
  });
  app.get('/admin/contacts/export', requireRole('admin'), async (req, res) => {
    const rows = await db('contacts').select('display_name', 'email', 'phone', 'organization', 'country', 'type', 'status').orderBy('created_at');
    await audit(db, req.user.id, 'crm.exported', 'contact', null, { rows: rows.length });
    const keys = ['display_name', 'email', 'phone', 'organization', 'country', 'type', 'status'];
    res.attachment('srca-contacts.csv').type('csv').send('\uFEFF' + [keys, ...rows.map(row => keys.map(key => row[key]))].map(row => row.map(csvCell).join(',')).join('\r\n'));
  });
  app.get('/admin/contacts/:id', allStaff, async (req, res) => {
    const contact = await db('contacts').where('id', v.uuid(req.params.id)).first();
    if (!contact) return res.sendStatus(404);
    const inquiries = await db('inquiries').where('contact_id', contact.id).orderBy('created_at', 'desc');
    const notes = await db('contact_notes as n').leftJoin('staff_users as u', 'u.id', 'n.author_id').where('n.contact_id', contact.id).select('n.*', 'u.display_name as author').orderBy('n.created_at', 'desc');
    res.render('admin/contact', { title: contact.display_name, contact, inquiries, notes, staff: await db('staff_users').where({ active: true }).select('id', 'display_name') });
  });
  app.post('/admin/contacts/:id', editors, async (req, res) => {
    const id = v.uuid(req.params.id);
    const status = v.choice(req.body.status, ['New','Contacted','In conversation','Partner/Donor','Closed'], 'status');
    const ownerId = req.body.owner_id ? v.uuid(req.body.owner_id) : null;
    if (ownerId && !await db('staff_users').where({ id: ownerId, active: true }).first()) return res.status(400).send('Choose an active owner.');
    await db.transaction(async tx => {
      const changed = await tx('contacts').where({ id }).update({ status, owner_id: ownerId });
      if (!changed) throw Object.assign(new Error('Contact not found.'), { status: 404 });
      await audit(tx, req.user.id, 'crm.updated', 'contact', id, { status, ownerId });
    });
    res.redirect(303, `/admin/contacts/${id}`);
  });
  app.post('/admin/contacts/:id/notes', editors, async (req, res) => {
    const id = v.uuid(req.params.id);
    await db.transaction(async tx => {
      await tx('contact_notes').insert({ id: randomUUID(), contact_id: id, author_id: req.user.id, body: v.text(req.body.body, 'note', 2000) });
      await audit(tx, req.user.id, 'crm.note-added', 'contact', id);
    });
    res.redirect(303, `/admin/contacts/${id}`);
  });
  app.post('/admin/inquiries/:id/responded', editors, async (req, res) => {
    const id = v.uuid(req.params.id);
    const inquiry = await db('inquiries').where({ id }).first();
    if (!inquiry) return res.sendStatus(404);
    await db.transaction(async tx => { await tx('inquiries').where({ id }).update({ staff_responded_at: new Date() }); await audit(tx, req.user.id, 'inquiry.response-recorded', 'inquiry', id); });
    res.redirect(303, `/admin/contacts/${inquiry.contact_id}`);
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
  app.get('/admin/roadmap', allStaff, (req, res) => res.render('admin/roadmap', { title: 'Team feature roadmap' }));
}
module.exports = { mountAdmin, csvCell };
