const { requireRole, audit } = require('../security');
const crm = require('../crm');
const v = require('../validation');
const communications = require('../communications');
const relationships=require('../relationships');
const triage=require('../triage');
const access=require('../access');
const pages=require('../admin-pages');
const allStaff = access.requirePermission('crm.view');
const editors = access.requirePermission('crm.edit');
function csvCell(value) {
  let text = String(value ?? '');
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
const staffList = db => db('staff_users').where({ active: true }).select('id', 'display_name').orderBy('display_name');
function context(req, filters = crm.filtersFrom(req.query)) {
  const view = req.query.view === 'list' ? 'list' : 'board';
  return { filters, view, stages: crm.STAGES, types: v.types, pageSize: crm.PAGE_SIZE,
    queryLink: changes => '/admin/contacts?' + new URLSearchParams({ ...filters, view, ...changes }).toString() };
}
const renderHtml = (res, template, values) => new Promise((resolve, reject) => res.render(template, values, (error, html) => error ? reject(error) : resolve(html)));
function mountCRM(app, { db }) {
  app.get('/admin/contacts', pages.anyPermission('crm.view','donors.view','donations.view'), async (req,res)=>res.render('admin/contacts',await pages.donorPage(db,req.user,req.query)));
  app.get('/api/crm/board', allStaff, async (req, res) => {
    const locals = context(req);
    const data = await crm.boardData(db, locals.filters, req.user);
    res.json({ total: data.total, html: await renderHtml(res, 'admin/partials/crm-board', { ...locals, ...data }) });
  });
  app.get('/api/crm/contacts', allStaff, async (req, res) => {
    const locals = context(req), data = await crm.contactPage(db, locals.filters, crm.pageFrom(req.query.page), req.user);
    const html = (await Promise.all(data.contacts.map(contact => renderHtml(res, 'admin/partials/crm-card', { ...locals, contact })))).join('');
    res.json({ html, page: data.page, hasMore: data.hasMore, total: data.total });
  });
  app.get('/admin/contacts/export', requireRole('admin'), async (req, res) => {
    // Preserve the explicit all-record export; filters never silently change its scope.
    const rows = await db('contacts').select('display_name', 'email', 'phone', 'organization', 'country', 'type', 'status', 'archived_at','is_demo').orderBy('created_at');
    await audit(db, req.user.id, 'crm.exported', 'contact', null, { rows: rows.length });
    const keys = ['display_name', 'email', 'phone', 'organization', 'country', 'type', 'status', 'archived_at','is_demo'];
    res.attachment('srca-contacts.csv').type('csv').send('\uFEFF' + [keys, ...rows.map(row => keys.map(key => row[key] instanceof Date ? row[key].toISOString() : row[key]))].map(row => row.map(csvCell).join(',')).join('\r\n'));
  });
  async function form(res, values, status = 200) {
    const staff = await relationships.eligibleStaff(db);
    const selected = values.contact?.owner_id;
    if (selected && !staff.some(person => person.id === selected)) {
      let id; try { id = v.uuid(selected); } catch { /* Preserve the validation error and entered form. */ }
      const previous = id ? await db('staff_users').where({ id }).select('id', 'display_name').first() : null;
      if (previous) staff.push({ ...previous, display_name: previous.display_name + ' (inactive; existing owner)' });
    }
    res.status(status).render('admin/contact-form', { title: values.contact?.id ? 'Edit contact' : 'New contact',
      stages: crm.STAGES, types: v.types, staff, error: '', ...values });
  }
  app.get('/admin/contacts/new', access.requirePermission('crm.create'), async (req, res) => form(res, { contact: { status: 'New', type: 'donor' } }));
  app.post('/admin/contacts', access.requirePermission('crm.create'), async (req, res) => {
    try { const row = await crm.saveContact(db, req.user, null, req.body); res.redirect(303, `/admin/contacts/${row.id}`); }
    catch (error) { if (![400, 409].includes(error.status)) throw error; await form(res, { contact: req.body, error: error.message }, error.status); }
  });
  // The contact page. extra carries an inline error (pageError) and the staff member's typed note, so a failed
  // action shows on the page they were using instead of a separate error page.
  async function contactPage(req, res, extra = {}, status = 200) {
    const detail = await crm.contactDetail(db, req.params.id, req.user);
    const assignStaff=access.can(req.user,'crm.assign')?await relationships.eligibleStaff(db):[];
    const ownerName=detail.contact.owner_id?(await db('staff_users').where({id:detail.contact.owner_id}).first('display_name'))?.display_name:null;
    res.status(status).render('admin/contact', { ...extra, ...detail, responseSaved:req.query.response==='saved', assignStaff, ownerName, triage: await triage.forContact(db, detail.contact.id), triageNotice: ['saved','saved-no-assign'].includes(req.query.triage) ? req.query.triage : '', triageStaff: access.can(req.user,'crm.edit') ? await relationships.eligibleStaff(db) : [], drafts: access.can(req.user,'crm.contact') && await access.editable(db,req.user,detail.contact.id,'crm.contact') && !detail.contact.archived_at ? await communications.drafts(db, detail.contact, req.query.template) : null, canEditContact:await access.editable(db,req.user,detail.contact.id), shareStaff:access.can(req.user,'crm.assign')?await relationships.eligibleStaff(db,'crm.view'):[], autoMessages:access.can(req.user,'crm.contact')&&await access.editable(db,req.user,detail.contact.id,'crm.contact')?await require('../customer-messages').page(db,req.user):null, autoHistory:await db('customer_message_outbox').where({contact_id:detail.contact.id}).select('id','channel','kind','status','created_at','last_error').orderBy('created_at','desc').limit(10), givingHistory:access.can(req.user,'donors.view')?await db('donations').where({contact_id:detail.contact.id}).orderBy('received_at','desc'):null, recurringGifts:access.can(req.user,'donors.view')?((await require('../recurring-gifts').forContacts(db,[detail.contact.id]))[detail.contact.id]||[]):[], collaborators:await db('contact_access as ca').join('staff_users as u','u.id','ca.staff_id').where('ca.contact_id',detail.contact.id).select('ca.staff_id','ca.access','u.display_name'), title: detail.contact.display_name, stages: crm.STAGES, staff: await staffList(db) });
  }
  // Expected problems (invalid input, someone else changed the record) are shown inline on the contact page.
  const inline = action => async (req, res) => {
    try { await action(req, res); }
    catch (error) {
      if (![400, 409].includes(error.status)) throw error;
      await contactPage(req, res, { pageError: error.message, noteBody: req.path.endsWith('/notes') ? String(req.body.body || '').slice(0, 2000) : '' }, error.status);
    }
  };
  app.post('/admin/contacts/:id/automatic-messages',access.requirePermission('crm.contact'),inline(async(req,res)=>{
    await require('../customer-messages').preferences(db,req.user,req.params.id,req.body);res.redirect(303,'/admin/contacts/'+req.params.id+'#automatic-messages');
  }));
  app.get('/admin/contacts/:id', allStaff, async (req, res) => contactPage(req, res));
  // AI triage accuracy: live agreement from staff reviews, plus the pre-launch evaluation on labeled inquiries.
  app.get('/admin/triage', allStaff, async (req, res) => {
    res.render('admin/triage', { title: 'AI inquiry triage', ...await triage.accuracy(db, req.user), evaluation: require('../../scripts/triage-eval').evaluate(), labels: triage.LABELS });
  });
  // AI triage: staff confirm or override the suggestion (src/triage.js). Overrides are logged to measure accuracy.
  app.post('/admin/contacts/:id/triage/:inquiryId', editors, inline(async (req, res) => {
    const result = await triage.review(db, req.user, req.params.id, req.params.inquiryId, req.body);
    res.redirect(303, `/admin/contacts/${v.uuid(req.params.id)}?triage=${result.ownerSkipped ? 'saved-no-assign' : 'saved'}#triage`);
  }));
  app.post('/admin/contacts/:id/owner',access.requirePermission('crm.assign'),inline(async(req,res)=>{await crm.assignOwner(db,req.user,req.params.id,req.body.owner_id,req.body.version);res.redirect(303,req.body.return_to==='board'?'/admin/contacts#crm-board':`/admin/contacts/${v.uuid(req.params.id)}`);}));
  app.get('/admin/contacts/:id/edit', editors, async (req, res) => {
    const { contact } = await crm.contactDetail(db, req.params.id, req.user);
    await access.contactAccess(db,req.user,contact.id,true);
    if (contact.archived_at) return res.redirect(303, `/admin/contacts/${contact.id}`);
    await form(res, { contact });
  });
  app.post('/admin/contacts/:id', editors, async (req, res) => {
    const id = v.uuid(req.params.id);
    try { await crm.saveContact(db, req.user, id, req.body); res.redirect(303, `/admin/contacts/${id}`); }
    catch (error) { if (![400, 409].includes(error.status)) throw error; await form(res, { contact: { ...req.body, id }, error: error.message }, error.status); }
  });
  app.post('/api/crm/contacts/:id/stage', editors, async (req, res) => {
    const contact = await crm.moveContact(db, req.user, req.params.id, req.body.status, req.body.version);
    res.json({ id: contact.id, status: contact.status, version: contact.version });
  });
  app.post('/admin/contacts/:id/draft-preferences', access.requirePermission('crm.contact'), inline(async (req, res) => {
    await crm.saveDraftPreferences(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/contacts/${v.uuid(req.params.id)}#message-drafts`);
  }));
  app.post('/admin/contacts/:id/stage', editors, inline(async (req, res) => {
    await crm.moveContact(db, req.user, req.params.id, req.body.status, req.body.version);
    res.redirect(303, req.body.return_to==='contact'?'/admin/contacts/'+v.uuid(req.params.id):'/admin/contacts');
  }));
  for (const [action, archived] of [['archive', true], ['restore', false]]) app.post(`/admin/contacts/:id/${action}`, access.requirePermission('crm.archive'), inline(async (req, res) => {
    const row = await crm.setArchived(db, req.user, req.params.id, req.body.version, archived);
    res.redirect(303, `/admin/contacts/${row.id}`);
  }));
  app.get('/admin/contacts/:id/delete', requireRole('admin'), async (req, res) => {
    const detail = await crm.contactDetail(db, req.params.id, req.user);
    if (!detail.contact.archived_at) return res.redirect(303, `/admin/contacts/${detail.contact.id}`);
    res.render('admin/contact-delete', { ...detail, title: 'Confirm permanent deletion' });
  });
  app.post('/admin/contacts/:id/delete', requireRole('admin'), async (req, res) => {
    await crm.deleteContact(db, req.user, req.params.id, req.body);
    res.redirect(303, '/admin/contacts?archive=archived');
  });
  async function personForm(res, contact, person, error = '', status = 200) {
    res.status(status).render('admin/person-form', { title: person.id ? 'Edit related person' : 'Add related person', contact, person, error });
  }
  app.get('/admin/contacts/:id/people/:personId/edit', editors, async (req, res) => {
    const { contact, people } = await crm.contactDetail(db, req.params.id, req.user);
    await access.contactAccess(db,req.user,contact.id,true);
    const person = people.find(row => row.id === v.uuid(req.params.personId));
    if (!person) return res.sendStatus(404);
    await personForm(res, contact, person);
  });
  app.post('/admin/contacts/:id/people', editors, async (req, res) => {
    try { await crm.savePerson(db, req.user, req.params.id, null, req.body); res.redirect(303, `/admin/contacts/${v.uuid(req.params.id)}`); }
    catch (error) {
      if (![400, 409].includes(error.status)) throw error;
      const { contact } = await crm.contactDetail(db, req.params.id, req.user);
      await personForm(res, { ...contact, version: req.body.version }, req.body, error.message, error.status);
    }
  });
  app.post('/admin/contacts/:id/people/:personId', editors, async (req, res) => {
    try { await crm.savePerson(db, req.user, req.params.id, req.params.personId, req.body); res.redirect(303, `/admin/contacts/${v.uuid(req.params.id)}`); }
    catch (error) {
      if (![400, 409].includes(error.status)) throw error;
      const { contact } = await crm.contactDetail(db, req.params.id, req.user);
      await personForm(res, { ...contact, version: req.body.version }, { ...req.body, id: v.uuid(req.params.personId) }, error.message, error.status);
    }
  });
  app.post('/admin/contacts/:id/people/:personId/delete', requireRole('admin'), async (req, res) => {
    await crm.removePerson(db, req.user, req.params.id, req.params.personId, req.body);
    res.redirect(303, `/admin/contacts/${v.uuid(req.params.id)}`);
  });
  app.post('/admin/contacts/:id/responses',access.requirePermission('crm.contact'),inline(async(req,res)=>{
    await crm.logResponse(db,req.user,req.params.id,req.body);
    res.redirect(303,'/admin/contacts/'+v.uuid(req.params.id)+'?response=saved#activity');
  }));
  app.post('/admin/contacts/:id/notes', editors, inline(async (req, res) => {
    await crm.addNote(db, req.user, req.params.id, req.body);
    res.redirect(303, `/admin/contacts/${v.uuid(req.params.id)}`);
  }));
  app.post('/admin/inquiries/:id/responded', access.requirePermission('crm.contact'), async (req, res) => {
    try {
      const contactId = await crm.recordResponse(db, req.user, req.params.id, req.body.version);
      res.redirect(303, `/admin/contacts/${contactId}`);
    } catch (error) {
      const inquiry = [400, 409].includes(error.status) && await db('inquiries').where({ id: v.uuid(req.params.id) }).first();
      if (!inquiry) throw error;
      req.params.id = inquiry.contact_id;
      await contactPage(req, res, { pageError: error.message }, error.status);
    }
  });
}
module.exports = { mountCRM, csvCell };
