// Staff Overview (/admin): what needs attention now, and what happened in the last 30 days.
// Every figure respects the viewer's permissions and record scope (assigned/shared leads, own field entries),
// and is null when the viewer can't see that area, so the page leaves it out.
const access = require('./access');
const crm = require('./crm');
const { donationQuery } = require('./relationships');

const DAY = 86400000;
// Inquiry reply age uses the CRM's business-day rule (src/crm.js), so the Overview and the CRM flag agree.
const { businessDaysSince, OVERDUE_BUSINESS_DAYS } = crm;

async function overview(db, user, now = new Date()) {
  const can = (key) => access.can(user, key);
  const since = db.raw("now() - interval '30 days'");
  const tasks = [];

  // Inquiries from contacts this person can see that nobody has replied to yet.
  tasks.push(
    can('crm.view')
      ? crm
          .filtered(db, { archive: 'active' }, user)
          .join('inquiries as i', 'i.contact_id', 'c.id')
          .whereNot('c.status', 'Closed')
          .whereNull('i.staff_responded_at')
          .select(
            db.raw('count(*)::int as count'),
            db.raw(
              "count(*) FILTER (WHERE (SELECT count(*) FROM generate_series(i.created_at + interval '1 day', ?::timestamptz, interval '1 day') d WHERE extract(isodow FROM d AT TIME ZONE 'UTC') < 6) >= 5)::int as overdue",
              [now],
            ),
          )
          .first()
      : null,
  );
  // Field entries waiting for review (reviewers) and the oldest one's age.
  tasks.push(
    can('field.view')
      ? access
          .scopeEntries(db('field_entries as e'), user)
          .where('e.status', 'pending')
          .select(db.raw('count(*)::int as count'), db.raw('min(e.created_at) as oldest'))
          .first()
          .then((r) => ({
            count: r.count,
            oldestDays: r.oldest ? Math.floor((now - new Date(r.oldest)) / DAY) : null,
            reviewer: can('field.review'),
          }))
      : null,
  );
  tasks.push(
    can('field.conflicts')
      ? db('sync_conflicts')
          .whereNull('resolved_at')
          .count('* as count')
          .first()
          .then((r) => Number(r.count))
      : null,
  );
  tasks.push(
    can('pitches.view')
      ? db('business_pitches')
          .where('status', 'New')
          .count('* as count')
          .first()
          .then((r) => Number(r.count))
      : null,
  );
  // Content versions sent for review, for people who can publish them.
  tasks.push(
    can('content.publish')
      ? db('content_revisions')
          .where('state', 'in_review')
          .count('* as count')
          .first()
          .then((r) => Number(r.count))
      : null,
  );

  // Last 30 days.
  tasks.push(
    access.canSeeGiving(user)
      ? donationQuery(db, user)
          .where('received_at', '>=', since)
          .select(
            db.raw('count(*)::int as count'),
            db.raw('coalesce(sum(amount_cents),0)::bigint as cents'),
            db.raw('coalesce(bool_and(NOT livemode), false) as test_only'),
          )
          .first()
          .then((r) => ({ count: r.count, cents: Number(r.cents), testOnly: r.count > 0 && r.test_only }))
      : null,
  );
  tasks.push(
    can('field.view')
      ? access
          .scopeEntries(db('field_entries as e'), user)
          .where('e.status', 'approved')
          .where('e.reviewed_at', '>=', since)
          .select(
            db.raw('count(*)::int as count'),
            db.raw(
              "coalesce(sum(CASE WHEN e.entry_type IN ('people_served','activity') THEN e.people_served ELSE 0 END),0)::int as people",
            ),
          )
          .first()
      : null,
  );
  tasks.push(
    can('crm.view')
      ? crm
          .filtered(db, { archive: 'active' }, user)
          .where('c.created_at', '>=', since)
          .count('* as count')
          .first()
          .then((r) => Number(r.count))
      : null,
  );

  // The signed-in person's own leads ("their clients"): how many, which are waiting for a reply, oldest first.
  tasks.push(can('crm.contact') ? myLeads(db, user, now) : null);

  const [unanswered, review, conflicts, pitches, content, gifts, approved, newContacts, mine] =
    await Promise.all(tasks);
  return {
    needs: { unanswered, review, conflicts, pitches, content },
    recent: { gifts, approved, newContacts },
    mine,
  };
}
async function myLeads(db, user, now) {
  const own = () => db('contacts as c').where({ 'c.owner_id': user.id }).whereNull('c.archived_at');
  const waitingQuery = () =>
    own()
      .join('inquiries as i', 'i.contact_id', 'c.id')
      .whereNot('c.status', 'Closed')
      .whereNull('i.staff_responded_at')
      .groupBy('c.id', 'c.display_name', 'c.organization', 'c.type')
      .select('c.id', 'c.display_name', 'c.organization', 'c.type', db.raw('min(i.created_at) as oldest'));
  const [total, counts, preview] = await Promise.all([
    own()
      .count('* as n')
      .first()
      .then((r) => Number(r.n)),
    db
      .from(waitingQuery().as('w'))
      .select(
        db.raw('count(*)::int as waiting'),
        db.raw(
          "count(*) FILTER(WHERE (SELECT count(*) FROM generate_series(w.oldest + interval '1 day',?::timestamptz,interval '1 day') d WHERE extract(isodow FROM d AT TIME ZONE 'UTC')<6)>=5)::int as overdue",
          [now],
        ),
      )
      .first(),
    waitingQuery().orderBy('oldest').limit(5),
  ]);
  return {
    total,
    waiting: counts.waiting,
    overdue: counts.overdue,
    oldest: preview.map((r) => ({ ...r, days: businessDaysSince(r.oldest, now) })),
  };
}

module.exports = { overview, businessDaysSince };
