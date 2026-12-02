// University project board (Trello: "Publish a university project board" and "Score university applications and
// track funded milestones"). Built on the worksheet tables from migration 202612020002:
//   opportunity        an open problem tied to a project or business (title, summary, skills, deadline, board status)
//   application        a university team's application, linked to the inquiry they sent through the contact form
//   application_review a reviewer's rubric scores (fit, feasibility, impact, team; 1-5) and decision
//   university_project an accepted application, with project_milestone (funded amounts) and project_report rows
// Public pages show only open opportunities. Applicant details stay in the staff workspace.
const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const access = require('./access');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const RUBRIC = [['score_fit', 'Fit with the problem'], ['score_feasibility', 'Feasibility'], ['score_impact', 'Likely impact'], ['score_team', 'Team and support']];
const DECISIONS = ['reviewing', 'accepted', 'declined'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const optionalDate = (value, name) => { if (!value) return null; if (!DATE.test(value) || Number.isNaN(Date.parse(value))) throw fail(`Check ${name}.`); return value; };
const ref = (prefix, key) => `${prefix}-${new Date().getUTCFullYear()}-${String(key).padStart(4, '0')}`;
const average = r => { const s = RUBRIC.map(([k]) => r[k]).filter(n => n !== null && n !== undefined); return s.length ? s.reduce((a, b) => a + Number(b), 0) / s.length : null; };

// ----- Opportunities (open problems) -----
const opportunityColumns = db => ['o.id', 'o.opportunity_ref', 'o.title', 'o.summary', 'o.skills', 'o.board_status', db.raw('o.opportunity_deadline::text as deadline'),
  db.raw('o.opportunity_window_start::text as window_start'), db.raw('o.opportunity_window_end::text as window_end'), 'i.id as initiative_id', 'i.name as initiative', 'i.pillar_id', 'i.is_demo'];
async function openOpportunities(db) {
  return db('opportunity as o').join('initiatives as i', 'i.initiative_key', 'o.initiative_key').where('o.board_status', 'open').whereNotNull('o.id')
    .where(function () { this.whereNull('o.opportunity_deadline').orWhere('o.opportunity_deadline', '>=', db.raw('current_date')); })
    .select(opportunityColumns(db)).orderByRaw('o.opportunity_deadline NULLS LAST').orderBy('o.title');
}
async function allOpportunities(db) {
  return db('opportunity as o').join('initiatives as i', 'i.initiative_key', 'o.initiative_key').whereNotNull('o.id')
    .select(opportunityColumns(db), db('application as a').whereRaw('a.opportunity_key = o.opportunity_key').count('*').as('applications'))
    .orderBy('o.created_at', 'desc');
}
async function opportunity(db, id) {
  const row = await db('opportunity as o').join('initiatives as i', 'i.initiative_key', 'o.initiative_key').where('o.id', v.uuid(id)).select(opportunityColumns(db)).first();
  if (!row) throw fail('Opportunity not found.', 404);
  return row;
}
async function saveOpportunity(db, actor, id, body) {
  const title = v.text(body.title, 'title', 140), summary = v.text(body.summary, 'problem summary', 2000), skills = v.text(body.skills || '', 'skills', 300, false);
  const status = v.choice(body.board_status, ['draft', 'open', 'closed'], 'board status');
  const deadline = optionalDate(body.deadline, 'application deadline'), start = optionalDate(body.window_start, 'project start'), end = optionalDate(body.window_end, 'project end');
  if (start && end && end < start) throw fail('The project end must be on or after its start.');
  const initiative = await db('initiatives').where({ id: v.uuid(body.initiative_id), active: true }).first();
  if (!initiative) throw fail('Choose the project or business this problem belongs to.');
  const values = { title, summary, skills, board_status: status, opportunity_deadline: deadline, opportunity_window_start: start, opportunity_window_end: end, initiative_key: initiative.initiative_key };
  return db.transaction(async tx => {
    if (id) {
      const n = await tx('opportunity').where({ id: v.uuid(id) }).update(values);
      if (!n) throw fail('Opportunity not found.', 404);
      await audit(tx, actor.id, 'university.opportunity-updated', 'opportunity', id, { status });
      return id;
    }
    const newId = randomUUID();
    const [row] = await tx('opportunity').insert({ ...values, id: newId, opportunity_ref: 'pending-' + newId }).returning('opportunity_key');
    await tx('opportunity').where({ id: newId }).update({ opportunity_ref: ref('OPP', row.opportunity_key) });
    await audit(tx, actor.id, 'university.opportunity-created', 'opportunity', newId, { status });
    return newId;
  });
}

// ----- Applications (from the public contact form) -----
// Called after a university inquiry is saved. A closed or unknown opportunity is ignored: the inquiry still
// reaches the CRM, so nobody's message is lost.
async function applyFromInquiry(db, inquiryId, opportunityId) {
  if (!opportunityId || !/^[0-9a-f-]{36}$/i.test(opportunityId)) return null;
  return db.transaction(async tx => {
    const inquiry = await tx('inquiries').where({ id: inquiryId }).first();
    const opp = await tx('opportunity').where({ id: opportunityId, board_status: 'open' }).first();
    if (!inquiry || inquiry.inquiry_type !== 'university' || !opp) return null;
    const id = randomUUID();
    const [row] = await tx('application').insert({ id, application_ref: 'pending-' + id, inquiry_key: inquiry.inquiry_key, opportunity_key: opp.opportunity_key,
      application_submitted_at: tx.fn.now(), application_status: 'submitted', applicant_consent: Boolean(inquiry.consented_at) }).returning('application_key');
    await tx('application').where({ id }).update({ application_ref: ref('APP', row.application_key) });
    await audit(tx, null, 'university.application-received', 'application', id, { opportunity: opp.id });
    return id;
  });
}
const applicationBase = db => db('application as a').join('opportunity as o', 'o.opportunity_key', 'a.opportunity_key')
  .join('inquiries as q', 'q.inquiry_key', 'a.inquiry_key').join('contacts as c', 'c.id', 'q.contact_id').whereNotNull('a.id');
async function applications(db, filters = {}, actor) {
  let q = access.scopeContacts(applicationBase(db), db, actor, 'c');
  if (filters.status) q = q.where('a.application_status', v.choice(filters.status, ['submitted', ...DECISIONS], 'status'));
  const rows = await q.select('a.id', 'a.application_ref', 'a.application_status', 'a.application_submitted_at', 'o.title as opportunity', 'o.id as opportunity_id',
    'q.sender_name', 'q.university_program', 'c.organization', 'c.id as contact_id').orderBy('a.application_submitted_at', 'desc').limit(200);
  const reviews = rows.length ? await db('application_review as r').join('application as a', 'a.application_key', 'r.application_key').whereIn('a.id', rows.map(r => r.id)).select('a.id', ...RUBRIC.map(([k]) => 'r.' + k)) : [];
  return rows.map(r => { const mine = reviews.filter(x => x.id === r.id).map(average).filter(n => n !== null); return { ...r, reviews: mine.length, score: mine.length ? mine.reduce((a, b) => a + b, 0) / mine.length : null }; });
}
async function applicationDetail(db, id) {
  const app = await applicationBase(db).where('a.id', v.uuid(id)).select('a.*', 'o.title as opportunity', 'o.id as opportunity_id', 'o.summary as opportunity_summary',
    'q.sender_name', 'q.sender_email', 'q.university_program', 'q.message', 'c.organization', 'c.id as contact_id').first();
  if (!app) throw fail('Application not found.', 404);
  const reviews = await db('application_review as r').join('staff_users as u', 'u.staff_key', 'r.reviewer_staff_key').where('r.application_key', app.application_key)
    .select('r.*', 'u.display_name as reviewer', 'u.id as reviewer_id').orderBy('r.reviewed_at', 'desc');
  const project = await db('university_project').where({ application_key: app.application_key }).first();
  return { application: app, reviews: reviews.map(r => ({ ...r, average: average(r) })), project, score: reviews.length ? reviews.map(average).reduce((a, b) => a + b, 0) / reviews.length : null };
}
// One rubric score per reviewer per application (a second save replaces the first).
async function score(db, actor, id, body) {
  const scores = Object.fromEntries(RUBRIC.map(([k, label]) => [k, v.number(body[k], label, { max: 5, integer: true })]));
  if (Object.values(scores).some(n => n < 1)) throw fail('Score each part from 1 to 5.');
  const note = v.text(body.review_note || '', 'review note', 2000, false);
  return db.transaction(async tx => {
    const app = await tx('application').where({ id: v.uuid(id) }).forUpdate().first();
    if (!app) throw fail('Application not found.', 404);
    const reviewer = await tx('staff_users').where({ id: actor.id }).first();
    const existing = await tx('application_review').where({ application_key: app.application_key, reviewer_staff_key: reviewer.staff_key }).first();
    if (existing) await tx('application_review').where({ application_review_key: existing.application_review_key }).update({ ...scores, review_note: note, reviewed_at: tx.fn.now() });
    else {
      const reviewId = randomUUID();
      const [row] = await tx('application_review').insert({ review_ref: 'pending-' + reviewId, application_key: app.application_key, reviewer_staff_key: reviewer.staff_key, ...scores, review_note: note }).returning('application_review_key');
      await tx('application_review').where({ application_review_key: row.application_review_key }).update({ review_ref: ref('REV', row.application_review_key) });
    }
    if (app.application_status === 'submitted') await tx('application').where({ application_key: app.application_key }).update({ application_status: 'reviewing' });
    await audit(tx, actor.id, 'university.application-scored', 'application', app.id, scores);
  });
}
// Decision. Accepting needs at least one rubric score and creates the university project.
async function decide(db, actor, id, body) {
  const decision = v.choice(body.decision, ['accepted', 'declined'], 'decision');
  return db.transaction(async tx => {
    const app = await tx('application').where({ id: v.uuid(id) }).forUpdate().first();
    if (!app) throw fail('Application not found.', 404);
    if (['accepted', 'declined'].includes(app.application_status)) throw fail(`This application was already ${app.application_status}.`, 409);
    const scored = await tx('application_review').where({ application_key: app.application_key }).count('* as n').first();
    if (!Number(scored.n)) throw fail('Score the application with the rubric before deciding.', 409);
    await tx('application').where({ application_key: app.application_key }).update({ application_status: decision });
    await tx('application_review').where({ application_key: app.application_key }).update({ application_decision: decision });
    let projectId = null;
    if (decision === 'accepted') {
      projectId = randomUUID();
      const opp = await tx('opportunity').where({ opportunity_key: app.opportunity_key }).first();
      const [row] = await tx('university_project').insert({ id: projectId, university_project_ref: 'pending-' + projectId, application_key: app.application_key, university_project_scope: opp.title }).returning('university_project_key');
      await tx('university_project').where({ id: projectId }).update({ university_project_ref: ref('UNI', row.university_project_key) });
    }
    await audit(tx, actor.id, 'university.application-' + decision, 'application', app.id, { project: projectId });
    return projectId;
  });
}

// ----- Projects: funded milestones and progress reports -----
async function projects(db, actor) {
  return access.scopeContacts(db('university_project as p').join('application as a', 'a.application_key', 'p.application_key').join('inquiries as q', 'q.inquiry_key', 'a.inquiry_key').join('contacts as c', 'c.id', 'q.contact_id'), db, actor, 'c')
    .whereNotNull('p.id').select('p.id', 'p.university_project_ref', 'p.university_project_scope', 'p.started_at', 'q.sender_name', 'q.university_program',
      db('project_milestone as m').whereRaw('m.university_project_key = p.university_project_key').count('*').as('milestones'),
      db('project_milestone as m').whereRaw('m.university_project_key = p.university_project_key').where('m.university_milestone_status', 'done').count('*').as('done'),
      db('project_milestone as m').whereRaw('m.university_project_key = p.university_project_key').sum('m.funding_cents').as('funding_cents'))
    .orderBy('p.started_at', 'desc');
}
async function projectDetail(db, id) {
  const project = await db('university_project as p').join('application as a', 'a.application_key', 'p.application_key').join('inquiries as q', 'q.inquiry_key', 'a.inquiry_key')
    .where('p.id', v.uuid(id)).select('p.*', 'a.id as application_id', 'a.application_ref', 'q.sender_name', 'q.university_program').first();
  if (!project) throw fail('University project not found.', 404);
  const [milestones, reports] = await Promise.all([
    db('project_milestone').where({ university_project_key: project.university_project_key }).select('*', db.raw('university_milestone_due_date::text as due')).orderByRaw('university_milestone_due_date NULLS LAST').orderBy('milestone_key'),
    db('project_report').where({ university_project_key: project.university_project_key }).orderBy('submitted_at', 'desc'),
  ]);
  return { project, milestones, reports };
}
async function addMilestone(db, actor, id, body) {
  const title = v.text(body.title, 'milestone', 200), due = optionalDate(body.due, 'due date');
  const dollars = v.number(body.funding, 'funding amount', { max: 1000000, optional: true });
  const project = await db('university_project').where({ id: v.uuid(id) }).first();
  if (!project) throw fail('University project not found.', 404);
  const milestoneId = randomUUID();
  try {
    await db('project_milestone').insert({ id: milestoneId, university_project_key: project.university_project_key, university_milestone: title, university_milestone_due_date: due,
      university_milestone_status: dollars ? 'funded' : 'planned', funding_cents: dollars === null ? null : Math.round(dollars * 100) });
  } catch (error) { if (error.code === '23505') throw fail('This project already has a milestone with that name.'); throw error; }
  await audit(db, actor.id, 'university.milestone-added', 'project_milestone', milestoneId, { funding_cents: dollars === null ? null : Math.round(dollars * 100) });
}
async function completeMilestone(db, actor, id, milestoneId) {
  const project = await db('university_project').where({ id: v.uuid(id) }).first();
  const n = project && await db('project_milestone').where({ id: v.uuid(milestoneId), university_project_key: project.university_project_key }).whereNot('university_milestone_status', 'done')
    .update({ university_milestone_status: 'done', completed_at: db.fn.now() });
  if (!n) throw fail('Milestone not found or already done.', 409);
  await audit(db, actor.id, 'university.milestone-done', 'project_milestone', milestoneId);
}
async function addReport(db, actor, id, body) {
  const text = v.text(body.report, 'progress report', 4000), status = v.choice(body.status || 'received', ['received', 'accepted', 'needs_changes'], 'report status');
  const project = await db('university_project').where({ id: v.uuid(id) }).first();
  if (!project) throw fail('University project not found.', 404);
  const reportId = randomUUID();
  try { await db('project_report').insert({ id: reportId, university_project_key: project.university_project_key, university_progress_report: text, university_report_status: status }); }
  catch (error) { if (error.code === '23505') throw fail('That report was already recorded.'); throw error; }
  await audit(db, actor.id, 'university.report-added', 'project_report', reportId, { status });
}
module.exports = { RUBRIC, openOpportunities, allOpportunities, opportunity, saveOpportunity, applyFromInquiry, applications, applicationDetail, score, decide, projects, projectDetail, addMilestone, completeMilestone, addReport, average };
