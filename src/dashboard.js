// Staff Overview (/admin): what needs attention now, and what happened in the last 30 days.
// Every figure respects the viewer's permissions and record scope (assigned/shared leads, own field entries),
// and is null when the viewer can't see that area, so the page leaves it out.
const access = require('./access');
const crm = require('./crm');
const { donationQuery } = require('./relationships');

const DAY = 86400000;
// Whole weekdays (Mon-Fri) between a date and now. An inquiry is overdue after 5 business days without a reply.
function businessDaysSince(date, now = new Date()) {
  let days = 0;
  for (let t = new Date(date).getTime() + DAY; t <= now.getTime(); t += DAY) {
    const weekday = new Date(t).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}

async function overview(db, user, now = new Date()) {
  const can = key => access.can(user, key);
  const since = db.raw("now() - interval '30 days'");
  const tasks = [];

  // Inquiries from contacts this person can see that nobody has replied to yet.
  tasks.push(can('crm.view') ? crm.filtered(db, { archive: 'active' }, user).join('inquiries as i', 'i.contact_id', 'c.id')
    .whereNull('i.staff_responded_at').select('i.created_at').orderBy('i.created_at').limit(1000)
    .then(rows => ({ count: rows.length, overdue: rows.filter(r => businessDaysSince(r.created_at, now) >= 5).length })) : null);
  // Field entries waiting for review (reviewers) and the oldest one's age.
  tasks.push(can('field.view') ? access.scopeEntries(db('field_entries as e'), user).where('e.status', 'pending')
    .select(db.raw('count(*)::int as count'), db.raw('min(e.created_at) as oldest')).first()
    .then(r => ({ count: r.count, oldestDays: r.oldest ? Math.floor((now - new Date(r.oldest)) / DAY) : null, reviewer: can('field.review') })) : null);
  tasks.push(can('field.conflicts') ? db('sync_conflicts').whereNull('resolved_at').count('* as count').first().then(r => Number(r.count)) : null);
  tasks.push(can('pitches.view') ? db('business_pitches').where('status', 'New').count('* as count').first().then(r => Number(r.count)) : null);
  // Content versions sent for review, for people who can publish them.
  tasks.push(can('content.publish') ? db('content_revisions').where('state', 'in_review').count('* as count').first().then(r => Number(r.count)) : null);

  // Last 30 days.
  tasks.push(can('donations.view') ? donationQuery(db, user).where('received_at', '>=', since)
    .select(db.raw('count(*)::int as count'), db.raw('coalesce(sum(amount_cents),0)::bigint as cents'), db.raw('coalesce(bool_and(NOT livemode), false) as test_only')).first()
    .then(r => ({ count: r.count, cents: Number(r.cents), testOnly: r.count > 0 && r.test_only })) : null);
  tasks.push(can('field.view') ? access.scopeEntries(db('field_entries as e'), user).where('e.status', 'approved').where('e.reviewed_at', '>=', since)
    .select(db.raw('count(*)::int as count'), db.raw("coalesce(sum(CASE WHEN e.entry_type = 'people_served' THEN e.people_served ELSE 0 END),0)::int as people")).first() : null);
  tasks.push(can('crm.view') ? crm.filtered(db, { archive: 'active' }, user).where('c.created_at', '>=', since).count('* as count').first().then(r => Number(r.count)) : null);

  const [unanswered, review, conflicts, pitches, content, gifts, approved, newContacts] = await Promise.all(tasks);
  return { needs: { unanswered, review, conflicts, pitches, content }, recent: { gifts, approved, newContacts } };
}

module.exports = { overview, businessDaysSince };
