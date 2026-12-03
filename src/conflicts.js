// Sync conflicts: when a device sends a different version of an entry the server already has, both versions
// are kept (services.js submitEntry). Staff compare them here and choose one. Nothing is deleted:
// - "Keep the current version" records the decision; the incoming version stays in the conflict record.
// - "Use the field version" copies its values onto the entry, adds any new photos and consents, keeps a
//   snapshot of the replaced values in the conflict record, and sends the entry back to review so public
//   results never change without a fresh approval.
// The device's next sync learns the decision and stops resending (or uploads its photos, if its version won).
const { createHash } = require('node:crypto');
const { audit } = require('./security');
const { fail } = require('./services');
const v = require('./validation');
const access=require('./access');
const { PUBLICATION_CONSENT_VERSION }=require('./privacy');

const ENTRY_FIELDS = ['initiative_id', 'occurred_on', 'entry_type', 'people_served', 'employees', 'hours', 'monthly_revenue', 'latitude', 'longitude', 'location_unavailable_reason', 'note', 'status', 'version', 'reviewed_by', 'reviewed_at', 'review_note','record_format_version','activity_kind','activity_summary','support_kind','school_term','work_status','units_completed','households_supported','jobs_started','reporting_month','next_steps'];

async function listConflicts(db) {
  return db('sync_conflicts as c').join('field_entries as e', 'e.id', 'c.entry_id').join('initiatives as i', 'i.id', 'e.initiative_id')
    .leftJoin('staff_users as s', 's.id', 'c.submitted_by').leftJoin('staff_users as r', 'r.id', 'c.resolved_by')
    .select('c.id', 'c.entry_id', 'c.received_at', 'c.resolved_at', 'c.resolution', 'i.name as project', 'e.occurred_on', 'e.entry_type', 's.display_name as submitter', 'r.display_name as resolver')
    .orderByRaw('c.resolved_at IS NOT NULL, c.received_at DESC').limit(200);
}

async function getConflict(db, id) {
  const conflict = await db('sync_conflicts as c').leftJoin('staff_users as s', 's.id', 'c.submitted_by').leftJoin('staff_users as r', 'r.id', 'c.resolved_by')
    .where('c.id', v.uuid(id)).select('c.*', 's.display_name as submitter', 'r.display_name as resolver').first();
  if (!conflict) return null;
  const entry = await db('field_entries as e').join('initiatives as i', 'i.id', 'e.initiative_id').leftJoin('staff_users as u', 'u.id', 'e.recorded_by')
    .where('e.id', conflict.entry_id).select('e.*', 'i.name as project', 'u.display_name as author').first();
  const incomingProject = await db('initiatives').where({ id: conflict.candidate.initiativeId }).select('name').first();
  const [photos, consents] = await Promise.all([
    db('entry_assets').where({ entry_id: entry.id }).count('* as n').first(),
    db('consents').where({ entry_id: entry.id }).count('* as n').first(),
  ]);
  return { conflict, entry, incomingProject: incomingProject?.name || 'Unknown project', counts: { photos: Number(photos.n), consents: Number(consents.n) } };
}

async function resolveConflict(db, user, id, body) {
  const choice = v.choice(body.choice, ['current', 'incoming'], 'version to keep');
  const note = v.text(body.note || '', 'note', 1000, false);
  const version = Number.parseInt(body.version, 10);
  return db.transaction(async tx => {
    const current=await access.current(tx,user);if(!access.can(current,'field.review')||!access.can(current,'field.conflicts'))throw access.fail('Your role cannot resolve sync conflicts.');
    const conflict = await tx('sync_conflicts').where({ id: v.uuid(id) }).forUpdate().first();
    if (!conflict) throw fail('Conflict not found.', 404);
    if (conflict.resolved_at) throw fail('Someone already resolved this conflict.', 409);
    const entry = await tx('field_entries').where({ id: conflict.entry_id }).forUpdate().first();
    if (entry.version !== version) throw fail('The entry changed since you opened this page. Refresh and compare again.', 409);
    const decided = { resolved_at: tx.fn.now(), resolved_by: user.id, resolution_note: note };
    if (choice === 'current') {
      await tx('sync_conflicts').where({ id: conflict.id }).update({ ...decided, resolution: 'kept_current' });
    } else {
      const c = conflict.candidate;
      const project = await tx('initiatives').where({ id: c.initiativeId, active: true }).first();
      if (!project) throw fail('The field version uses a project that is no longer active. Keep the current version instead.', 409);
      if (c.type === 'business_metrics' && project.kind !== 'business') throw fail('The field version records business metrics for a project that is not a business.', 409);
      const previous = Object.fromEntries(ENTRY_FIELDS.map(field => [field, entry[field]]));
      await tx('field_entries').where({ id: entry.id }).update({
        initiative_id: c.initiativeId, occurred_on: c.date, entry_type: c.type, people_served: c.peopleServed, employees: c.employees,
        hours: c.hours, monthly_revenue: c.monthlyRevenue, latitude: c.latitude, longitude: c.longitude,
        location_unavailable_reason: c.locationUnavailableReason, note: c.note, ...require('./field-activities').extraColumns(c),
        submission_hash: conflict.candidate_hash || createHash('sha256').update(JSON.stringify(c)).digest('hex'),
        version: entry.version + 1, status: 'pending', reviewed_by: null, reviewed_at: null, review_note: null,
      });
      // New photos and consents from the field version are added; existing ones are kept.
      if (c.consents?.length) await tx('consents').insert(c.consents.map(x => ({ id: x.id, entry_id: entry.id, person_name: x.personName, consented_by: x.consentedBy, subject_is_child:Boolean(x.subjectIsChild??x.guardianConsent), guardian_consent: x.guardianConsent, publication_consent_version:c.publicationConsentVersion||'pre-2026-12-01', consented_at: x.consentedAt, recorded_by: conflict.submitted_by }))).onConflict('id').ignore();
      if (c.photos?.length) await tx('entry_assets').insert(c.photos.map(p => ({ id: p.id, entry_id: entry.id, alt_text: p.altText, has_people: p.hasPeople }))).onConflict('id').ignore();
      const links = (c.photos || []).filter(p => p.hasPeople).flatMap(p => (c.consents || []).map(x => ({ asset_id: p.id, consent_id: x.id })));
      if (links.length) await tx('asset_consents').insert(links).onConflict(['asset_id', 'consent_id']).ignore();
      await tx('sync_conflicts').where({ id: conflict.id }).update({ ...decided, resolution: 'used_incoming', previous: JSON.stringify(previous) });
    }
    await audit(tx, user.id, 'field.conflict-resolved', 'entry', entry.id, { conflictId: conflict.id, choice });
  });
}

module.exports = { listConflicts, getConflict, resolveConflict };
