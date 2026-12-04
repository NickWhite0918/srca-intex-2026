const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const { enqueue } = require('./communications');
const access = require('./access');
const customerMessages = require('./customer-messages');
// Inquiry reply times. An inquiry is overdue after 5 business days with no staff response recorded
// (recordResponse sets staff_responded_at). Business days are Monday-Friday counted in UTC, starting the day
// after the inquiry arrived. Public holidays are not excluded: SRCA has not given a holiday calendar.
const OVERDUE_BUSINESS_DAYS = 5;
const DAY = 86400000;
function businessDaysSince(date, now = new Date()) {
  let days = 0;
  for (let t = new Date(date).getTime() + DAY; t <= now.getTime(); t += DAY) {
    const weekday = new Date(t).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}
// The same count in SQL, so the "No reply" filter and the flag agree.
const BUSINESS_DAYS_SQL =
  "(SELECT count(*) FROM generate_series(iq.created_at + interval '1 day', now(), interval '1 day') AS d WHERE extract(isodow FROM d AT TIME ZONE 'UTC') < 6)";
function withReplyAge(rows, now = new Date()) {
  return rows.map((r) => {
    const days = r.oldest_unanswered_at ? businessDaysSince(r.oldest_unanswered_at, now) : null;
    return { ...r, reply_business_days: days, reply_overdue: days !== null && days >= OVERDUE_BUSINESS_DAYS };
  });
}
async function authorize(tx, actor, id, key = 'crm.edit', write = true) {
  const current = await access.current(tx, actor);
  if (!access.can(current, key)) throw fail('Your role does not allow this action.', 403);
  if (id) await access.contactAccess(tx, current, id, write, key);
  return current;
}
async function decorate(db, rows, actor) {
  if (!actor) return rows;
  const grants = await db('contact_access')
    .where({ staff_id: actor.id, access: 'edit' })
    .whereIn(
      'contact_id',
      rows.map((r) => r.id),
    )
    .pluck('contact_id');
  const showGiving = access.can(actor, 'donors.view') || access.can(actor, 'donations.view');
  const gifts =
    showGiving && rows.length
      ? await db('donations')
          .whereIn(
            'contact_id',
            rows.map((r) => r.id),
          )
          .where({ livemode: true })
          .groupBy('contact_id')
          .select('contact_id')
          .count('* as count')
          .sum('amount_cents as cents')
          .max('received_at as latest')
      : [];
  // Latest AI triage per lead, for the "Possible spam" and "High value" tags (staff decisions win over suggestions).
  const triaged = rows.length
    ? (
        await db.raw(
          `SELECT DISTINCT ON (contact_id) contact_id, coalesce(final_spam,predicted_spam) AS spam, coalesce(final_value,predicted_value) AS value FROM inquiry_triage WHERE contact_id = ANY(?) ORDER BY contact_id, created_at DESC`,
          [rows.map((r) => r.id)],
        )
      ).rows
    : [];
  // Monthly (recurring) gifts per lead for the Monthly donor tag, shown to the same people who can see giving.
  const recurring = showGiving
    ? await require('./recurring-gifts').forContacts(
        db,
        rows.map((r) => r.id),
      )
    : {};
  return rows.map((r) => {
    const gift = gifts.find((g) => g.contact_id === r.id);
    const t = triaged.find((x) => x.contact_id === r.id);
    return {
      ...r,
      recurring: (recurring[r.id] || [])[0] || null,
      triage: t ? { spam: t.spam, value: t.value } : null,
      can_edit:
        access.can(actor, 'crm.edit') &&
        (access.can(actor, 'crm.all') || r.owner_id === actor.id || grants.includes(r.id)),
      can_contact:
        access.can(actor, 'crm.contact') &&
        (access.can(actor, 'crm.all') || r.owner_id === actor.id || grants.includes(r.id)),
      giving: showGiving
        ? {
            count: Number(gift?.count || 0),
            cents: access.can(actor, 'donations.view') ? Number(gift?.cents || 0) : null,
            latest: gift?.latest || null,
          }
        : null,
    };
  });
}
const STAGES = Object.freeze(['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed']);
// What each stage means, shown under the board columns and in stage menus so staff file leads the same way.
// Partner/Donor is the success stage; Closed means the conversation ended without a partnership.
const STAGE_HELP = Object.freeze({
  New: 'Just arrived. Nobody has replied yet.',
  Contacted: 'We replied and are waiting to hear back.',
  'In conversation': 'Talking about how they could help.',
  'Partner/Donor': 'Gave or agreed to partner. Keep them updated.',
  Closed: 'Not moving forward: declined, stopped replying after follow-ups, or not a fit. History is kept.',
});
const STAGE_OPTION = Object.freeze({
  'Partner/Donor': 'Partner/Donor (gave or agreed to partner)',
  Closed: 'Closed (not moving forward)',
});
const PAGE_SIZE = 50;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
function email(value, required = true) {
  const result = v.text(value || '', 'email', 254, required).toLowerCase();
  if (result && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) throw fail('Enter a valid email address.');
  return result || null;
}
function version(value) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
    throw fail('Refresh the record before saving.');
  return Number(value);
}
// Sortable CRM table columns: SQL to order by, and the direction a first click uses (A–Z for text, biggest or newest
// first for numbers and dates). Giving only sorts for staff who may see gifts.
const SORTS = Object.freeze({
  name: { sql: 'lower(c.display_name)', first: 'asc' },
  organization: { sql: "nullif(lower(c.organization), '')", first: 'asc' },
  status: { sql: `array_position(ARRAY[${STAGES.map((s) => `'${s.replace(/'/g, "''")}'`).join(',')}]::text[], c.status)`, first: 'asc' },
  type: { sql: 'c.type', first: 'asc' },
  owner: { sql: 'lower(u.display_name)', first: 'asc' },
  inquiries: { sql: '(SELECT count(*) FROM inquiries iq WHERE iq.contact_id = c.id)', first: 'desc' },
  giving: { sql: '(SELECT sum(d.amount_cents) FROM donations d WHERE d.contact_id = c.id AND d.livemode)', first: 'desc' },
  activity: { sql: 'coalesce((SELECT max(iq.created_at) FROM inquiries iq WHERE iq.contact_id = c.id), c.updated_at)', first: 'desc' },
});
function filtersFrom(query) {
  const filters = {
    q: v.text(query.q || '', 'search', 200, false),
    type: query.type || '',
    status: query.status || '',
    pillar: query.pillar || '',
    relationship: query.relationship || '',
    owner: query.owner || '',
    reply: query.reply || '',
    archive: query.archive === 'archived' ? 'archived' : 'active',
    // Table column sort (views/admin/contacts.ejs). Unknown values fall back to the newest-updated order.
    sort: Object.hasOwn(SORTS, query.sort) ? query.sort : '',
    dir: query.dir === 'desc' ? 'desc' : query.dir === 'asc' ? 'asc' : '',
  };
  if (filters.relationship) v.choice(filters.relationship, ['supporters', 'repeat'], 'relationship filter');
  if (filters.reply) v.choice(filters.reply, ['overdue'], 'reply filter');
  if (filters.type) v.choice(filters.type, v.types, 'contact type');
  if (filters.status) v.choice(filters.status, STAGES, 'status');
  if (filters.pillar) v.choice(filters.pillar, v.pillars, 'pillar');
  // owner=me shows the signed-in person's own leads ("My leads").
  if (filters.owner && !['unassigned', 'me'].includes(filters.owner)) v.uuid(filters.owner);
  return filters;
}
function pageFrom(value) {
  if (!value) return 1;
  if (
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < 1 ||
    Number(value) > 1000000
  )
    throw fail('Choose a valid page.');
  return Number(value);
}
function filtered(db, filters, actor) {
  let query = db('contacts as c');
  if (actor) access.scopeContacts(query, db, actor);
  query =
    filters.archive === 'archived' ? query.whereNotNull('c.archived_at') : query.whereNull('c.archived_at');
  if (filters.relationship === 'supporters')
    query.where(function () {
      this.whereIn('c.type', ['donor', 'funder']).orWhere('c.status', 'Partner/Donor');
      if (actor && (access.can(actor, 'donors.view') || access.can(actor, 'donations.view')))
        this.orWhereExists(db('donations as d').select(db.raw('1')).whereRaw('d.contact_id=c.id'));
    });
  if (filters.relationship === 'repeat') {
    if (actor && !access.can(actor, 'donors.view') && !access.can(actor, 'donations.view'))
      throw fail('Your role cannot view giving history.', 403);
    query.whereRaw('(SELECT count(*) FROM donations d WHERE d.contact_id=c.id AND d.livemode=true)>=2');
  }
  if (filters.reply === 'overdue')
    query.whereExists(
      db('inquiries as iq')
        .select(db.raw('1'))
        .whereRaw('iq.contact_id = c.id')
        .whereNull('iq.staff_responded_at')
        .whereRaw(`${BUSINESS_DAYS_SQL} >= ?`, [OVERDUE_BUSINESS_DAYS]),
    );
  if (filters.type) query.where('c.type', filters.type);
  if (filters.status) query.where('c.status', filters.status);
  if (filters.owner === 'unassigned') query.whereNull('c.owner_id');
  else if (filters.owner === 'me') query.where('c.owner_id', actor ? actor.id : null);
  else if (filters.owner) query.where('c.owner_id', filters.owner);
  if (filters.pillar)
    query.whereExists(
      db('inquiries as iq')
        .join('inquiry_pillars as ip', 'ip.inquiry_id', 'iq.id')
        .whereRaw('iq.contact_id = c.id')
        .where('ip.pillar_id', filters.pillar),
    );
  if (filters.q) {
    const term = `%${filters.q.replace(/[\\%_]/g, '\\$&')}%`;
    query.where(function search() {
      this.whereILike('c.display_name', term)
        .orWhereILike('c.email', term)
        .orWhereILike('c.organization', term);
    });
  }
  return query;
}
function contactRows(db, query, order) {
  query.leftJoin('staff_users as u', 'u.id', 'c.owner_id');
  // A chosen column sorts first (empty values last); ties keep the newest-updated order.
  if (order) query.orderByRaw(`${order.sql} ${order.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST`);
  return query
    .select('c.*', 'u.display_name as owner_name')
    .select(db('inquiries as iq').whereRaw('iq.contact_id = c.id').count('*').as('inquiry_count'))
    .select(db('inquiries as iq').whereRaw('iq.contact_id = c.id').max('iq.created_at').as('last_inquiry_at'))
    .select(
      db('inquiries as iq')
        .whereRaw('iq.contact_id = c.id')
        .whereNull('iq.staff_responded_at')
        .min('iq.created_at')
        .as('oldest_unanswered_at'),
    )
    .orderBy('c.updated_at', 'desc')
    .orderBy('c.id');
}
function sortOrder(filters, actor) {
  const sort = SORTS[filters.sort];
  if (!sort) return null;
  if (filters.sort === 'giving' && !(actor && (access.can(actor, 'donors.view') || access.can(actor, 'donations.view')))) return null;
  return { sql: sort.sql, dir: filters.dir || sort.first };
}
async function contactPage(db, filters, page = 1, actor) {
  const [count, contacts] = await Promise.all([
    filtered(db, filters, actor).count('* as total').first(),
    contactRows(db, filtered(db, filters, actor), sortOrder(filters, actor))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
  ]);
  const total = Number(count.total);
  return {
    contacts: withReplyAge(await decorate(db, contacts, actor)),
    page,
    total,
    hasMore: page * PAGE_SIZE < total,
  };
}
async function boardData(db, filters, actor) {
  const counts = await filtered(db, filters, actor)
    .select('c.status')
    .count('* as total')
    .groupBy('c.status');
  const stages = await Promise.all(
    STAGES.map(async (status) => {
      const total = Number(counts.find((row) => row.status === status)?.total || 0);
      const contacts = total
        ? await contactRows(db, filtered(db, filters, actor).where('c.status', status)).limit(PAGE_SIZE)
        : [];
      return {
        status,
        total,
        contacts: withReplyAge(await decorate(db, contacts, actor)),
        hasMore: total > PAGE_SIZE,
      };
    }),
  );
  return { columns: stages, total: stages.reduce((sum, stage) => sum + stage.total, 0) };
}
async function contactDetail(db, id, actor) {
  if (actor) await access.contactAccess(db, actor, id);
  const contact = await db('contacts')
    .where({ id: v.uuid(id) })
    .first();
  if (!contact) throw fail('Contact not found.', 404);
  const [inquiries, notes, people, responses] = await Promise.all([
    db('inquiries').where({ contact_id: id }).orderBy('created_at', 'desc'),
    db('contact_notes as n')
      .leftJoin('staff_users as u', 'u.id', 'n.author_id')
      .where('n.contact_id', id)
      .select('n.*', 'u.display_name as author')
      .orderBy('n.created_at', 'desc'),
    db('contact_people').where({ contact_id: id }).orderBy('display_name').orderBy('id'),
    db('contact_responses as r').leftJoin('staff_users as u','u.id','r.staff_id').where('r.contact_id',id).select('r.*','u.display_name as author').orderBy('r.occurred_at','desc'),
  ]);
  return { contact, inquiries, notes, people, responses };
}
async function lockedContact(tx, id, expected, allowArchived = false) {
  const contact = await tx('contacts')
    .where({ id: v.uuid(id) })
    .forUpdate()
    .first();
  if (!contact) throw fail('Contact not found.', 404);
  if (contact.version !== version(expected))
    throw fail(
      'This record changed in another session or received a new inquiry. Refresh it and review the latest version.',
      409,
    );
  if (contact.archived_at && !allowArchived)
    throw fail('Restore this archived record before making changes.', 409);
  return contact;
}
// Quick assign from the lead page or a board card (people with crm.assign). Same checks as the full edit form:
// version check, the new owner must be active staff allowed to contact leads, and the assignment alert is queued.
async function assignOwner(db, actor, id, ownerValue, expected) {
  return db.transaction(async (tx) => {
    await authorize(tx, actor, id, 'crm.assign');
    const existing = await lockedContact(tx, id, expected);
    return assignOwnerInTransaction(tx, actor, existing, ownerValue);
  });
}
async function assignOwnerInTransaction(tx, actor, existing, ownerValue) {
  const ownerId = await owner(tx, ownerValue || null, existing.owner_id);
  if (ownerId === existing.owner_id) return existing;
  const result = await touch(tx, existing.id, { owner_id: ownerId });
  await audit(tx, actor.id, 'crm.assigned', 'contact', existing.id, { from: existing.owner_id, to: ownerId });
  if (ownerId) await enqueue(tx, 'assignment', existing.id, existing.id, String(result.version));
  await customerMessages.enqueueStaff(
    tx,
    'staff_assignment',
    existing.id,
    existing.id,
    ownerId,
    actor.id,
    result.version,
  );
  return result;
}
async function touch(tx, id, updates = {}) {
  const [row] = await tx('contacts')
    .where({ id })
    .update({ ...updates, version: tx.raw('version + 1'), updated_at: tx.fn.now() })
    .returning('*');
  return row;
}
async function owner(tx, value, existingOwnerId = null) {
  if (!value) return null;
  const id = v.uuid(value);
  if (id !== existingOwnerId) {
    const person = await tx('staff_users').where({ id, active: true }).first();
    if (!person || !access.can(await access.load(tx, person), 'crm.contact'))
      throw fail('Choose an active staff member allowed to contact leads.');
  }
  return id;
}
function contactFields(body) {
  return {
    display_name: v.text(body.display_name, 'name', 120),
    email: email(body.email),
    country: v.text(body.country, 'country', 100),
    type: v.choice(body.type, v.types, 'contact type'),
    phone: v.text(body.phone || '', 'phone', 60, false),
    organization: v.text(body.organization || '', 'organization', 150, false),
    organization_role: v.text(body.organization_role || '', 'role', 150, false),
  };
}
async function duplicateMessage(operation) {
  try {
    return await operation();
  } catch (error) {
    if (error.code === '23505')
      throw fail(
        'A CRM record already uses that email address. Open the existing record or use a different email.',
        409,
      );
    throw error;
  }
}
async function saveContact(db, actor, id, body) {
  const fields = contactFields(body),
    status = v.choice(body.status || 'New', STAGES, 'status');
  return duplicateMessage(() =>
    db.transaction(async (tx) => {
      const current = await authorize(tx, actor, id, id ? 'crm.edit' : 'crm.create');
      const existing = id ? await lockedContact(tx, id, body.version) : null;
      if (
        !access.can(current, 'crm.assign') &&
        body.owner_id !== undefined &&
        (body.owner_id || null) !== (existing ? existing.owner_id : current.id)
      )
        throw fail('Only a CRM manager or admin can assign leads.', 403);
      const ownerId =
        !id && !access.can(current, 'crm.assign')
          ? current.id
          : await owner(
              tx,
              access.can(current, 'crm.assign') ? body.owner_id : existing.owner_id,
              existing?.owner_id,
            );
      if (!id) {
        const [contact] = await tx('contacts')
          .insert({ id: randomUUID(), ...fields, status, owner_id: ownerId })
          .returning('*');
        await audit(tx, actor.id, 'crm.created', 'contact', contact.id);
        await enqueue(tx, 'lead', contact.id, contact.id);
        if (ownerId) await enqueue(tx, 'assignment', contact.id, contact.id, String(contact.version));
        await customerMessages.enqueueStaff(
          tx,
          'staff_assignment',
          contact.id,
          contact.id,
          ownerId,
          actor.id,
          contact.version,
        );
        return contact;
      }
      const result = await touch(tx, id, { ...fields, status, owner_id: ownerId });
      await audit(tx, actor.id, 'crm.updated', 'contact', id, {
        fields: Object.keys(fields).concat(['status', 'owner_id']),
      });
      if (ownerId && ownerId !== existing.owner_id) {
        await enqueue(tx, 'assignment', id, id, String(result.version));
        await customerMessages.enqueueStaff(
          tx,
          'staff_assignment',
          id,
          id,
          ownerId,
          actor.id,
          result.version,
        );
      }
      return result;
    }),
  );
}
async function moveContact(db, actor, id, status, expected) {
  v.choice(status, STAGES, 'status');
  return db.transaction(async (tx) => {
    await authorize(tx, actor, id);
    const contact = await lockedContact(tx, id, expected);
    const result = await touch(tx, id, { status });
    await audit(tx, actor.id, 'crm.stage-changed', 'contact', id, { from: contact.status, to: status });
    return result;
  });
}
async function saveDraftPreferences(db, actor, id, input) {
  return db.transaction(async (tx) => {
    await authorize(tx, actor, id, 'crm.contact');
    await lockedContact(tx, id, input.version);
    const row = await touch(tx, id, {
      email_drafts_enabled: input.email_drafts_enabled === 'yes',
      sms_drafts_enabled: input.sms_drafts_enabled === 'yes',
    });
    await audit(tx, actor.id, 'crm.draft_preferences_changed', 'contact', id);
    return row;
  });
}
async function setArchived(db, actor, id, expected, archived) {
  return db.transaction(async (tx) => {
    await authorize(tx, actor, id, 'crm.archive');
    const contact = await lockedContact(tx, id, expected, true);
    if (Boolean(contact.archived_at) === archived)
      throw fail('The archive state changed. Refresh this record.', 409);
    const result = await touch(tx, id, {
      archived_at: archived ? tx.fn.now() : null,
      archived_by: archived ? actor.id : null,
    });
    await audit(tx, actor.id, archived ? 'crm.archived' : 'crm.restored', 'contact', id);
    return result;
  });
}
async function savePerson(db, actor, contactId, personId, body) {
  const fields = {
    display_name: v.text(body.display_name, 'name', 120),
    email: email(body.email, false),
    phone: v.text(body.phone || '', 'phone', 60, false),
    organization_role: v.text(body.organization_role || '', 'role', 150, false),
  };
  if (!fields.email && !fields.phone) throw fail('Provide an email address or phone number for this person.');
  return duplicateMessage(() =>
    db.transaction(async (tx) => {
      await authorize(tx, actor, contactId);
      await lockedContact(tx, contactId, body.version);
      const id = personId ? v.uuid(personId) : randomUUID();
      if (personId) {
        if (
          !(await tx('contact_people')
            .where({ id, contact_id: contactId })
            .update({ ...fields, updated_at: tx.fn.now() }))
        )
          throw fail('Related person not found.', 404);
      } else await tx('contact_people').insert({ id, contact_id: contactId, ...fields });
      await touch(tx, contactId);
      await audit(
        tx,
        actor.id,
        personId ? 'crm.person-updated' : 'crm.person-created',
        'contact',
        contactId,
        { personId: id },
      );
      return id;
    }),
  );
}
async function removePerson(db, actor, contactId, personId, body) {
  if (actor.role !== 'admin') throw fail('Only admins can permanently remove records.', 403);
  return db.transaction(async (tx) => {
    if ((await access.current(tx, actor)).role !== 'admin') throw fail('Admin access required.', 403);
    await authorize(tx, actor, contactId);
    await lockedContact(tx, contactId, body.version);
    if (body.confirm !== 'remove') throw fail('Confirm removal of this related person.');
    if (
      !(await tx('contact_people')
        .where({ id: v.uuid(personId), contact_id: contactId })
        .delete())
    )
      throw fail('Related person not found.', 404);
    await touch(tx, contactId);
    await audit(tx, actor.id, 'crm.person-deleted', 'contact', contactId, { personId });
  });
}
async function addNote(db, actor, id, body) {
  const text = v.text(body.body, 'note', 2000);
  return db.transaction(async (tx) => {
    await authorize(tx, actor, id);
    await lockedContact(tx, id, body.version);
    await tx('contact_notes').insert({ id: randomUUID(), contact_id: id, author_id: actor.id, body: text });
    await touch(tx, id);
    await audit(tx, actor.id, 'crm.note-added', 'contact', id);
  });
}
async function recordResponse(db, actor, inquiryId, expected) {
  return db.transaction(async (tx) => {
    const inquiry = await tx('inquiries')
      .where({ id: v.uuid(inquiryId) })
      .first();
    if (!inquiry) throw fail('Inquiry not found.', 404);
    await authorize(tx, actor, inquiry.contact_id, 'crm.contact');
    await lockedContact(tx, inquiry.contact_id, expected);
    if (inquiry.staff_responded_at) return inquiry.contact_id;
    await tx('contact_responses').insert({id:randomUUID(),contact_id:inquiry.contact_id,inquiry_id:inquiry.id,staff_id:actor.id,channel:'other'});
    await tx('inquiries').where({ id: inquiryId }).update({ staff_responded_at: tx.fn.now() });
    await touch(tx, inquiry.contact_id);
    await audit(tx, actor.id, 'inquiry.response-recorded', 'inquiry', inquiryId);
    return inquiry.contact_id;
  });
}
async function logResponse(db, actor, id, body) {
  const channel=v.choice(body.channel,['email','sms','phone','other'],'response channel');
  const summary=v.text(body.summary||'','response note',2000,false);
  return db.transaction(async tx=>{
    await authorize(tx,actor,id,'crm.contact');
    await lockedContact(tx,id,body.version);
    const inquiryId=body.inquiry_id?v.uuid(body.inquiry_id):null;
    if(inquiryId&&!(await tx('inquiries').where({id:inquiryId,contact_id:id}).first()))throw fail('Choose an inquiry from this relationship.');
    await tx('contact_responses').insert({id:randomUUID(),contact_id:id,inquiry_id:inquiryId,staff_id:actor.id,channel,summary});
    if(inquiryId)await tx('inquiries').where({id:inquiryId}).whereNull('staff_responded_at').update({staff_responded_at:tx.fn.now()});
    await touch(tx,id);
    await audit(tx,actor.id,'crm.response-recorded','contact',id,{channel});
  });
}
async function deleteContact(db, actor, id, body) {
  if (actor.role !== 'admin') throw fail('Only admins can permanently delete records.', 403);
  return db.transaction(async (tx) => {
    const current = await access.current(tx, actor);
    if (current.role !== 'admin') throw fail('Admin access required.', 403);
    const contact = await lockedContact(tx, id, body.version, true);
    if (!contact.archived_at) throw fail('Archive this record before permanently deleting it.', 409);
    if (body.confirm_email !== contact.email)
      throw fail('Type the exact primary email address to confirm deletion.');
    const counts = {};
    counts.responses = await tx('contact_responses').where({contact_id:id}).delete();
    counts.notes = await tx('contact_notes').where({ contact_id: id }).delete();
    counts.people = await tx('contact_people').where({ contact_id: id }).delete();
    counts.inquiries = await tx('inquiries').where({ contact_id: id }).delete();
    await tx('contacts').where({ id }).delete();
    await audit(tx, actor.id, 'crm.deleted', 'contact', id, counts);
  });
}
module.exports = {
  SORTS,
  assignOwnerInTransaction,
  assignOwner,
  STAGES,
  STAGE_HELP,
  STAGE_OPTION,
  PAGE_SIZE,
  OVERDUE_BUSINESS_DAYS,
  businessDaysSince,
  withReplyAge,
  filtersFrom,
  pageFrom,
  filtered,
  contactPage,
  boardData,
  contactDetail,
  decorate,
  saveContact,
  moveContact,
  saveDraftPreferences,
  setArchived,
  savePerson,
  removePerson,
  addNote,
  recordResponse,
  logResponse,
  deleteContact,
};
