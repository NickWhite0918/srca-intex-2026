const { randomUUID } = require('node:crypto');
const access = require('./access');
const v = require('./validation');
const { audit } = require('./security');
const fail = (message, status = 400) => Object.assign(Error(message), { status });
async function resubmit(db, actor, id, input) {
  return db.transaction(async (tx) => {
    const user = await access.current(tx, actor);
    if (!access.can(user, 'field.submit')) throw fail('Your role cannot submit field work.', 403);
    const entry = await tx('field_entries')
      .where({ id: v.uuid(id), recorded_by: actor.id })
      .forUpdate()
      .first();
    if (!entry) throw fail('Entry not found.', 404);
    if (entry.status !== 'rejected' || entry.version !== Number(input.version))
      throw fail('This report changed. Refresh before correcting it.', 409);
    const changes = {
      next_steps: null,
      note: v.text(input.note || '', 'private note and next steps', 3000, false),
    };
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal' }).format(new Date());
    const date = v.text(input.date, 'report date', 10);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      date > today
    )
      throw fail('Choose a valid date on or before today in the Solomon Islands.');
    changes.occurred_on = date;
    if (entry.entry_type === 'activity')
      changes.activity_summary = v.text(input.activity_summary, 'what happened', 1000);
    const fields =
      entry.entry_type === 'business_metrics'
        ? [
            ['employees', 100000, true],
            ['hours', 1000000, false],
            ['monthly_revenue', 1000000000, false],
          ]
        : [
            ['people_served', 1000000, true],
            ['households_supported', 1000000, true],
            ['units_completed', 1000000, true],
            ['jobs_started', 100000, true],
          ];
    for (const [field, max, integer] of fields)
      if (Object.hasOwn(input, field) && entry[field] !== null)
        changes[field] = v.number(input[field], field.replaceAll('_', ' '), {
          integer,
          max,
          optional: entry.entry_type !== 'business_metrics',
        });
    await tx('field_entry_history').insert({
      id: randomUUID(),
      entry_id: id,
      version: entry.version,
      changed_by: actor.id,
      snapshot: JSON.stringify(entry),
    });
    await tx('field_entries')
      .where({ id })
      .update({
        ...changes,
        status: 'pending',
        version: entry.version + 1,
        reviewed_by: null,
        reviewed_at: null,
        review_note: null,
      });
    await audit(tx, actor.id, 'field.corrected_and_resubmitted', 'entry', id, { version: entry.version + 1 });
    return id;
  });
}
module.exports = { resubmit };
