// Donor updates (Trello: "Draft donor updates from approved field data").
// Staff pick a period and, optionally, a focus area. The draft is written only from APPROVED field entries,
// each figure keeps links to the entries it came from, and nothing is marked ready for donors until someone
// with publish permission approves it. Editing an approved update returns it to draft.
const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const PILLAR_NAMES = { education: 'Education', 'basic-needs': 'Basic human needs', 'job-creation': 'Job creation' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function period(body) {
  const start = String(body.period_start || ''), end = String(body.period_end || '');
  if (!DATE.test(start) || !DATE.test(end) || Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) throw fail('Choose a start and end date.');
  if (end < start) throw fail('The end date must be on or after the start date.');
  if ((Date.parse(end) - Date.parse(start)) / 86400000 > 366) throw fail('Choose a period of one year or less.');
  return { start, end };
}
const pillarFrom = value => (value ? v.choice(value, v.pillars, 'focus area') : null);
const longDate = iso => new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso + 'T00:00:00Z'));
const money = n => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });

// Approved entries in the period, grouped by project or business.
async function sourcesFor(db, start, end, pillar) {
  let q = db('field_entries as e').join('initiatives as i', 'i.id', 'e.initiative_id')
    .where('e.status', 'approved').where('e.is_demo',false).where('i.active', true).whereBetween('e.occurred_on', [start, end]);
  if (pillar) q = q.where('i.pillar_id', pillar);
  return q.select('e.id', 'e.entry_type', 'e.people_served', 'e.employees', 'e.monthly_revenue', 'e.reporting_month', db.raw('e.occurred_on::text as occurred_on'),
    'i.id as initiative_id', 'i.name', 'i.kind', 'i.locality', 'i.is_demo', 'i.pillar_id').orderBy('i.name').orderBy('e.occurred_on');
}
function summarize(rows) {
  const groups = new Map();
  for (const r of rows) {
    const g = groups.get(r.initiative_id) || { name: r.name, kind: r.kind, locality: r.locality, demo: r.is_demo, people: 0, visits: 0, latest: null, entries: [] };
    if (['people_served','activity'].includes(r.entry_type)) g.people += r.people_served || 0;
    if (['visit','activity'].includes(r.entry_type)) g.visits += 1;
    if (r.entry_type === 'business_metrics' && (!g.latest || (r.reporting_month||r.occurred_on.slice(0,7)) >= (g.latest.reporting_month||g.latest.occurred_on.slice(0,7)))) g.latest = r;
    g.entries.push(r); groups.set(r.initiative_id, g);
  }
  return [...groups.values()];
}
function draftText(groups, start, end, pillar) {
  const area = pillar ? PILLAR_NAMES[pillar] : 'all three focus areas';
  const people = groups.reduce((n, g) => n + g.people, 0), visits = groups.reduce((n, g) => n + g.visits, 0);
  const lines = [`Between ${longDate(start)} and ${longDate(end)}, SRCA's field team recorded ${visits} approved visit${visits === 1 ? '' : 's'} and served ${people} ${people === 1 ? 'person' : 'people'} at ${groups.length} project and business site${groups.length === 1 ? '' : 's'} in ${area}.`, ''];
  for (const g of groups) {
    const parts = [];
    if (g.people) parts.push(`${g.people} ${g.people === 1 ? 'person' : 'people'} served`);
    if (g.visits) parts.push(`${g.visits} visit${g.visits === 1 ? '' : 's'}`);
    if (g.latest) {
      const b = g.latest, facts = [];
      if (b.employees !== null) facts.push(`${b.employees} employee${b.employees === 1 ? '' : 's'}`);
      if (b.monthly_revenue !== null) facts.push(`${money(b.monthly_revenue)} SBD monthly revenue`);
      if (facts.length) parts.push(`${facts.join(', ')} (reported ${longDate(b.occurred_on)})`);
    }
    lines.push(`• ${g.name}${g.locality ? ` (${g.locality})` : ''}${g.demo ? ' [example project, not real results]' : ''}: ${parts.join('; ') || 'a field report was approved'}.`);
  }
  lines.push('', 'These figures come only from field reports that SRCA staff reviewed and approved. People-served totals count service encounters, not unique individuals.');
  return lines.join('\n');
}

async function create(db, actor, body) {
  const { start, end } = period(body), pillar = pillarFrom(body.pillar);
  const rows = await sourcesFor(db, start, end, pillar);
  if (!rows.length) throw fail('There are no approved field entries in that period. Choose a different period or focus area.');
  const groups = summarize(rows);
  const id = randomUUID();
  const title = `${pillar ? PILLAR_NAMES[pillar] : 'SRCA'} update: ${longDate(start)} to ${longDate(end)}`;
  await db.transaction(async tx => {
    await tx('donor_updates').insert({ id, title: title.slice(0, 160), body: draftText(groups, start, end, pillar), pillar_id: pillar, period_start: start, period_end: end, created_by: actor.id });
    await tx('donor_update_sources').insert(rows.map(r => ({ donor_update_id: id, field_entry_id: r.id })));
    await audit(tx, actor.id, 'donor-update.drafted', 'donor_update', id, { entries: rows.length });
  });
  return id;
}
async function list(db) {
  return db('donor_updates as d').leftJoin('staff_users as u', 'u.id', 'd.created_by')
    .select('d.id', 'd.title', 'd.status', 'd.pillar_id', db.raw('d.period_start::text as period_start'), db.raw('d.period_end::text as period_end'), 'd.updated_at', 'u.display_name as author')
    .orderBy('d.created_at', 'desc').limit(100);
}
async function detail(db, id) {
  const update = await db('donor_updates as d').leftJoin('staff_users as a', 'a.id', 'd.approved_by').leftJoin('staff_users as c', 'c.id', 'd.created_by')
    .where('d.id', v.uuid(id)).select('d.*', db.raw('d.period_start::text as period_start'), db.raw('d.period_end::text as period_end'), 'a.display_name as approver', 'c.display_name as author').first();
  if (!update) throw fail('Donor update not found.', 404);
  const rows = await db('donor_update_sources as s').join('field_entries as e', 'e.id', 's.field_entry_id').join('initiatives as i', 'i.id', 'e.initiative_id')
    .where('s.donor_update_id', update.id)
    .select('e.id', 'e.entry_type', 'e.people_served', 'e.employees', 'e.monthly_revenue', 'e.reporting_month', 'e.status', db.raw('e.occurred_on::text as occurred_on'), 'i.id as initiative_id', 'i.name', 'i.kind', 'i.locality', 'i.is_demo')
    .orderBy('i.name').orderBy('e.occurred_on');
  // An entry that was later un-approved no longer supports the figures: flag it so staff redraft.
  return { update, groups: summarize(rows), stale: rows.filter(r => r.status !== 'approved').length };
}
async function locked(tx, id, version) {
  const row = await tx('donor_updates').where({ id: v.uuid(id) }).forUpdate().first();
  if (!row) throw fail('Donor update not found.', 404);
  if (String(row.version) !== String(version)) throw fail('Someone else changed this update. Your text is below; copy it, then reload to see their version.', 409);
  return row;
}
async function save(db, actor, id, body) {
  const title = v.text(body.title, 'title', 160), text = v.text(body.body, 'update text', 8000);
  return db.transaction(async tx => {
    const row = await locked(tx, id, body.version);
    await tx('donor_updates').where({ id: row.id }).update({ title, body: text, status: 'draft', approved_by: null, approved_at: null, updated_by: actor.id, updated_at: tx.fn.now(), version: row.version + 1 });
    await audit(tx, actor.id, row.status === 'approved' ? 'donor-update.edited-after-approval' : 'donor-update.edited', 'donor_update', row.id);
  });
}
async function approve(db, actor, id, body) {
  return db.transaction(async tx => {
    const row = await locked(tx, id, body.version);
    const unapproved = await tx('donor_update_sources as s').join('field_entries as e', 'e.id', 's.field_entry_id').where('s.donor_update_id', row.id).whereNot('e.status', 'approved').count('* as n').first();
    if (Number(unapproved.n)) throw fail('Some supporting field entries are no longer approved. Draft a new update for this period instead.', 409);
    await tx('donor_updates').where({ id: row.id }).update({ status: 'approved', approved_by: actor.id, approved_at: tx.fn.now(), updated_at: tx.fn.now(), version: row.version + 1 });
    await audit(tx, actor.id, 'donor-update.approved', 'donor_update', row.id);
  });
}
module.exports = { create, list, detail, save, approve, period, draftText, summarize, PILLAR_NAMES };
