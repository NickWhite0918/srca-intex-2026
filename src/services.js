const { randomUUID, createHash } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const { enqueue } = require('./communications');
const customerMessages=require('./customer-messages');
const { PRIVACY_NOTICE_VERSION, PUBLICATION_CONSENT_VERSION } = require('./privacy');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Field-by-field check of a public inquiry, so the form can show every problem next to its field.
// submitInquiry below repeats these rules and remains the authority before anything is saved.
function inquiryErrors(body) {
  const errors = {};
  const check = (field, rule, message) => { try { rule(); } catch (error) { errors[field] = message || error.message; } };
  const type = v.types.includes(body.type) ? body.type : null;
  check('type', () => v.choice(body.type, v.types, 'inquiry type'), 'Choose what best describes you.');
  check('name', () => v.text(body.name, 'name', 120), 'Enter your name (up to 120 characters).');
  check('email', () => { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.text(body.email, 'email', 254))) throw fail('Enter a valid email address.'); });
  check('country', () => v.text(body.country, 'country', 100), 'Enter your country or state.');
  check('message', () => v.text(body.message, 'message', 4000), 'Tell us a little about how you’d like to help (up to 4,000 characters).');
  check('pillars', () => v.list(body.pillars, v.pillars, 'at least one focus area'), 'Choose at least one focus area.');
  check('support_types', () => v.list(body.support_types, v.supportTypes, 'at least one type of support'), 'Choose at least one way to help.');
  check('consent', () => { if (body.consent !== 'yes') throw fail('Please agree so we can store your details and reply.'); });
  check('phone', () => {v.text(body.phone || '', 'phone', 60, false);if(body.sms_opt_in==='yes'&&!customerMessages.phone(body.phone))throw fail('For texts, include a valid phone number starting with + and your country code.');});
  check('organization', () => v.text(body.organization || '', 'organization', 150, false));
  check('organization_role', () => v.text(body.organization_role || '', 'role', 150, false));
  check('university_program', () => v.text(body.university_program || '', 'university and program', 200, type === 'university'), 'Enter your university and program.');
  check('giving_range', () => v.text(body.giving_range || '', 'giving range', 80, ['donor', 'funder'].includes(type)), 'Choose a giving range, or “Prefer to discuss”.');
  return errors;
}

async function submitInquiry(db, body) {
  if (body.website) return { accepted: true }; // Honeypot: never create a CRM record for a filled hidden field.
  const email = v.text(body.email, 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Enter a valid email address.');
  const type = v.choice(body.type, v.types, 'inquiry type');
  const name = v.text(body.name, 'name', 120);
  const country = v.text(body.country, 'country', 100);
  const message = v.text(body.message, 'message', 4000);
  const pillars = v.list(body.pillars, v.pillars, 'at least one pillar');
  const support = v.list(body.support_types, v.supportTypes, 'at least one type of support');
  if (body.consent !== 'yes') throw fail('Consent to be contacted is required.');
  const organization = v.text(body.organization || '', 'organization', 150, false);
  const program = v.text(body.university_program || '', 'university and program', 200, type === 'university');
  const giving = v.text(body.giving_range || '', 'giving range', 80, ['donor', 'funder'].includes(type));
  const smsPhone=customerMessages.phone(body.phone);
  if(body.sms_opt_in==='yes'&&!smsPhone)throw fail('For texts, include a valid phone number starting with + and your country code.');
  const source = v.text(body.source_page || '/contact', 'source page', 200);
  if (!source.startsWith('/') || source.startsWith('//')) throw fail('Invalid source page.');
  return db.transaction(async tx => {
    const previousContact = await tx('contacts').where({ email }).select('id').first();
    let [contact] = await tx('contacts').insert({ id: randomUUID(), email, display_name: name, country, type,
      phone: v.text(body.phone || '', 'phone', 60, false), organization,
      organization_role: v.text(body.organization_role || '', 'organization role', 150, false) }).onConflict('email').merge(['email']).returning('*');
    // The no-op email upsert locks the matched row, including against concurrent deletion.
    // Active repeats preserve staff ownership, stage and profile; archived matches reopen below.
    const wasArchived = Boolean(contact.archived_at);
    const [updated] = await tx('contacts').where({ id: contact.id }).update({
      version: tx.raw('version + 1'), updated_at: tx.fn.now(),
      ...(wasArchived ? { archived_at: null, archived_by: null, status: 'New' } : {}),
      ...(body.sms_opt_in==='yes'?{sms_consent_at:tx.fn.now(),sms_consent_phone:smsPhone}:{}),
    }).returning('*');
    if (wasArchived) await audit(tx, null, 'crm.reopened-by-inquiry', 'contact', contact.id, { from: contact.status, to: 'New' });
    contact = updated;
    const id = randomUUID();
    const newsletterOptIn = body.newsletter_opt_in === 'yes';
    await tx('inquiries').insert({ id, contact_id: contact.id, inquiry_type: type, message,
      giving_range: giving || null, university_program: program || null, source_page: source,
      newsletter_opt_in: newsletterOptIn, newsletter_opted_in_at: newsletterOptIn ? new Date() : null,
      privacy_notice_version: PRIVACY_NOTICE_VERSION, consented_at: new Date(),
      sender_name: name, sender_email: email, sender_phone:smsPhone||null,sms_opted_in_at:body.sms_opt_in==='yes'?new Date():null,sender_snapshot_source: 'submitted' });
    await tx('inquiry_pillars').insert(pillars.map(pillar_id => ({ inquiry_id: id, pillar_id })));
    await tx('inquiry_support_types').insert(support.map(support_type => ({ inquiry_id: id, support_type })));
    // AI triage suggestion for staff (src/triage.js); a problem here never loses the inquiry.
    await require('./triage').record(tx, { inquiryId: id, contact, type, message, pillars, support, organization, giving,
      organizationRole: v.text(body.organization_role || '', 'organization role', 150, false), program });
    await audit(tx, null, 'inquiry.created', 'inquiry', id);
    if (!previousContact) await enqueue(tx, 'lead', contact.id, contact.id);
    await enqueue(tx, 'inquiry', id, contact.id);
    await customerMessages.enqueue(tx,'inquiry',id,contact.id);
    await customerMessages.enqueueStaff(tx,'staff_inquiry',id,contact.id,contact.owner_id,null);
    return { accepted: true, id };
  });
}

const fieldActivities=require('./field-activities');
function validateEntry(body) {
  const id = v.uuid(body.id);
  const initiativeId = v.uuid(body.initiativeId);
  const type = v.choice(body.type, ['visit', 'people_served', 'business_metrics', 'activity'], 'entry type');
  const date = v.text(body.date, 'date', 10);
  const parsedDate = new Date(`${date}T00:00:00Z`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== date || date > today) throw fail('Choose a valid date on or before today in the Solomon Islands.');
  let latitude = body.latitude ?? null, longitude = body.longitude ?? null;
  if (latitude !== null || longitude !== null) {
    if (typeof latitude !== 'number' || typeof longitude !== 'number' || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw fail('Check the GPS coordinates.');
  }
  const reason = v.text(body.locationUnavailableReason || '', 'location note', 250, latitude === null);
  const photos = body.photos || [], consents = body.consents || [];
  if (!Array.isArray(photos) || photos.length > 5 || !Array.isArray(consents) || consents.length > 20) throw fail('Use up to five photos and twenty consent records per entry.');
  const normalizedPhotos = photos.map(p => ({ id: v.uuid(p.id), altText: v.text(p.altText, 'photo description', 250), hasPeople: p.hasPeople === true }));
  const normalizedConsents = consents.map(c => {
    const at = new Date(c.consentedAt);
    if (Number.isNaN(at.valueOf()) || at > new Date(Date.now() + 86400000)) throw fail('Check the consent date.');
    const personName = v.text(c.personName, 'person shown', 120);
    const guardianConsent = c.guardianConsent === true;
    const subjectIsChild = c.subjectIsChild === true || guardianConsent;
    if (subjectIsChild && !guardianConsent) throw fail('A parent or guardian must consent before a child’s photo can be shared.');
    return { id: v.uuid(c.id), personName, consentedBy: v.text(c.consentedBy || (subjectIsChild ? '' : personName), 'person who gave consent', 120), subjectIsChild, guardianConsent, consentedAt: at.toISOString() };
  });
  if (new Set(normalizedPhotos.map(x => x.id)).size !== photos.length || new Set(normalizedConsents.map(x => x.id)).size !== consents.length) throw fail('Photo and consent identifiers must be unique.');
  if (photos.some(x => x.hasPeople) && !consents.length) throw fail('Record consent for every person shown before saving photos of people.');
  return { id, initiativeId, type, date, latitude, longitude, locationUnavailableReason: reason,
    note: v.text(body.note || '', 'note', 2000, false),
    peopleServed: type === 'people_served' || (type === 'activity' && body.activityKind!=='check_in') ? v.number(body.peopleServed, type==='people_served'?'people served':'people supported', { integer: true, max: 1000000, optional:type==='activity' }) : null,
    employees: type === 'business_metrics' ? v.number(body.employees, 'employees', { integer: true, max: 100000 }) : null,
    hours: type === 'business_metrics' ? v.number(body.hours, 'hours', { max: 1000000 }) : null,
    monthlyRevenue: type === 'business_metrics' ? v.number(body.monthlyRevenue, 'monthly revenue') : null,
    photos: normalizedPhotos, consents: normalizedConsents, ...fieldActivities.validate(body,type,date) };
}

async function submitEntry(db, actor, body) {
  const entry = validateEntry(body);
  const hash = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  return db.transaction(async tx => {
    const access=require('./access');const current=await access.current(tx,actor);if(!access.can(current,'field.submit'))throw fail('Your role cannot submit field entries.',403);
    // Serialize a UUID's retries across app instances, including simultaneous first submissions.
    await tx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [entry.id]);
    const existing = await tx('field_entries').where({ id: entry.id }).first();
    if (existing) {
      if (existing.recorded_by !== actor.id) throw fail('This entry belongs to another staff account.', 403);
      if (existing.submission_hash === hash) return { id: existing.id, duplicate: true, version: existing.version };
      // A device retrying the same different version gets the same conflict back (and staff's decision, once
      // made) instead of adding another conflict record.
      const prior = await tx('sync_conflicts').where({ entry_id: entry.id, candidate_hash: hash }).orderBy('received_at', 'desc').first();
      if (prior) return { conflict: true, conflictId: prior.id, resolution: prior.resolution || null, version: existing.version };
      const conflictId = randomUUID();
      await tx('sync_conflicts').insert({ id: conflictId, entry_id: entry.id, submitted_by: actor.id, candidate: JSON.stringify({...entry,publicationConsentVersion:PUBLICATION_CONSENT_VERSION}), candidate_hash: hash });
      await audit(tx, actor.id, 'field.conflict', 'entry', entry.id, { conflictId });
      return { conflict: true, conflictId, version: existing.version };
    }
    const initiative = await tx('initiatives').where({ id: entry.initiativeId, active: true }).first();
    if (!initiative) throw fail('Choose an active project or business.');
    if(initiative.is_demo)throw fail('This is an example. Choose a real active SRCA project or business. Your saved entry remains on this device.');
    if(entry.activityKind==='education'&&initiative.pillar_id!=='education')throw fail('Choose an education project for education support.');
    if(['household','construction'].includes(entry.activityKind)&&initiative.pillar_id!=='basic-needs')throw fail('Choose a water, shelter or household-support project.');
    if(entry.activityKind==='training'&&initiative.pillar_id!=='job-creation')throw fail('Choose an employment or training project.');
    if (entry.type === 'business_metrics' && initiative.kind !== 'business') throw fail('Business metrics require a business.');
    await tx('field_entries').insert({ id: entry.id, initiative_id: entry.initiativeId, recorded_by: actor.id,
      occurred_on: entry.date, entry_type: entry.type, people_served: entry.peopleServed, employees: entry.employees,
      hours: entry.hours, monthly_revenue: entry.monthlyRevenue, latitude: entry.latitude, longitude: entry.longitude,
      location_unavailable_reason: entry.locationUnavailableReason, note: entry.note, submission_hash: hash, ...fieldActivities.extraColumns(entry) });
    if (entry.consents.length) await tx('consents').insert(entry.consents.map(c => ({ id: c.id, entry_id: entry.id, person_name: c.personName, consented_by: c.consentedBy, subject_is_child: c.subjectIsChild, guardian_consent: c.guardianConsent, consented_at: c.consentedAt, publication_consent_version: PUBLICATION_CONSENT_VERSION, recorded_by: actor.id })));
    if (entry.photos.length) await tx('entry_assets').insert(entry.photos.map(p => ({ id: p.id, entry_id: entry.id, alt_text: p.altText, has_people: p.hasPeople })));
    const links = entry.photos.filter(p => p.hasPeople).flatMap(p => entry.consents.map(c => ({ asset_id: p.id, consent_id: c.id })));
    if (links.length) await tx('asset_consents').insert(links);
    await audit(tx, actor.id, 'field.created', 'entry', entry.id);
    return { id: entry.id, duplicate: false, version: 1 };
  });
}

async function reviewEntry(db, actor, id, status, version, note = '') {
  v.uuid(id); v.choice(status, ['approved', 'rejected'], 'review decision');
  const expectedVersion = v.number(version, 'record version', { integer: true });
  return db.transaction(async tx => {
    const access=require('./access');const current=await access.current(tx,actor);if(!access.can(current,'field.review'))throw fail('Your role cannot review field entries.',403);
    const entry = await tx('field_entries').where({ id }).forUpdate().first();
    if (!entry) throw fail('Entry not found.', 404);
    if (entry.version !== expectedVersion) throw fail('Someone changed this entry. Reload and review the current version.', 409);
    // The field team needs to know what to fix, so rejecting requires a reason.
    if (status === 'rejected' && !String(note || '').trim()) throw fail('Add a short review note so the field team knows why this was rejected.', 400);
    const incomplete = await tx('entry_assets').where({ entry_id: id }).whereNull('uploaded_at').first();
    if (status === 'approved' && incomplete) throw fail('Wait for every photo to finish syncing before approval.', 409);
    if (status === 'approved') {
      const invalid = await tx('entry_assets as a').where({ 'a.entry_id': id, 'a.has_people': true })
        .whereNotExists(tx('asset_consents as ac').join('consents as c', 'c.id', 'ac.consent_id').whereRaw('ac.asset_id = a.id').whereNull('c.withdrawn_at'))
        .orWhere(function () { this.where({ 'a.entry_id': id, 'a.has_people': true }).whereExists(tx('asset_consents as ac').join('consents as c', 'c.id', 'ac.consent_id').whereRaw('ac.asset_id = a.id').whereNotNull('c.withdrawn_at')); }).first();
      if (invalid) throw fail('A photo has missing or withdrawn consent. Remove the photo before approving.', 409);
    }
    await tx('field_entries').where({ id }).update({ status, version: entry.version + 1, reviewed_by: actor.id, reviewed_at: new Date(), review_note: v.text(note || '', 'review note', 1000, false) });
    await audit(tx, actor.id, `field.${status}`, 'entry', id, { previousVersion: entry.version });
  });
}

async function publicMetrics(db, pillar) {
  let query = db('field_entries as e').join('initiatives as i', 'i.id', 'e.initiative_id').where({ 'e.status': 'approved', 'i.active': true });
  if (pillar) query = query.where('i.pillar_id', pillar);
  const row = await query.select(db.raw("coalesce(sum(CASE WHEN e.entry_type IN ('people_served','activity') THEN e.people_served ELSE 0 END),0)::int as people, count(*) FILTER (WHERE e.entry_type IN ('visit','activity'))::int as visits, count(*)::int as entries, max(e.occurred_on)::text as as_of")).first();
  return row;
}
// Public project and business sites: active initiatives with at least one approved field entry, with
// their approved totals. Uses the same approval rules as publicMetrics; raw field GPS is never used.
async function publicSites(db) {
  return db('initiatives as i').join('field_entries as e', function () { this.on('e.initiative_id', 'i.id').andOnVal('e.status', 'approved'); })
    .where('i.active', true)
    .groupBy('i.id').orderBy('i.name')
    .select('i.slug', 'i.name', 'i.kind', 'i.pillar_id', 'i.locality', 'i.summary', 'i.is_demo', 'i.public_latitude', 'i.public_longitude',
      db.raw("coalesce(sum(CASE WHEN e.entry_type IN ('people_served','activity') THEN e.people_served ELSE 0 END),0)::int as people"),
      db.raw("count(*) FILTER (WHERE e.entry_type IN ('visit','activity'))::int as visits"),
      db.raw('count(*)::int as entries'), db.raw('max(e.occurred_on)::text as as_of'));
}
// Map sites: public sites that also have a project-level public location, plus labeled example projects and
// businesses (is_demo) that have a map point but no approved results yet. Examples carry zero results and an
// Example label on the map, so the map shows where each kind of work happens without inventing any numbers;
// counters and the "approved results" list use publicSites, which examples never enter without approved reports.
async function publicMapSites(db) {
  const sites = (await publicSites(db)).filter(site => site.public_latitude !== null && site.public_longitude !== null);
  const examples = await db('initiatives').where({ active: true, is_demo: true }).whereNotNull('public_latitude').whereNotNull('public_longitude')
    .whereNotIn('slug', sites.map(site => site.slug)).orderBy('name')
    .select('slug', 'name', 'kind', 'pillar_id', 'locality', 'summary', 'is_demo', 'public_latitude', 'public_longitude');
  return [...sites, ...examples.map(site => ({ ...site, people: 0, visits: 0, entries: 0, as_of: null, example_only: true }))];
}
async function publicPhotos(db, assetId) {
  const query = db('entry_assets as a').join('field_entries as e', 'e.id', 'a.entry_id').join('initiatives as i', 'i.id', 'e.initiative_id')
    .where({ 'e.status': 'approved', 'i.active': true }).whereNotNull('a.uploaded_at')
    .where(function () {
      this.where('a.has_people', false).orWhere(function () {
        this.whereExists(db('asset_consents as ac').whereRaw('ac.asset_id = a.id'))
          .whereNotExists(db('asset_consents as ac').join('consents as c', 'c.id', 'ac.consent_id').whereRaw('ac.asset_id = a.id').whereNotNull('c.withdrawn_at'));
      });
    }).select('a.id', 'a.alt_text', 'i.name', 'i.slug').orderBy('a.created_at', 'desc');
  return assetId ? query.where('a.id', assetId) : query.limit(50);
}
module.exports = { submitInquiry, inquiryErrors, validateEntry, submitEntry, reviewEntry, publicMetrics, publicSites, publicMapSites, publicPhotos, fail };
