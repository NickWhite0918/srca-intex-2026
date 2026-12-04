// Business idea pitches: submitted on the public Businesses page, reviewed privately by staff.
const { randomUUID, randomInt } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const { PRIVACY_NOTICE_VERSION } = require('./privacy');

const PROVINCES = Object.freeze(['Central', 'Choiseul', 'Guadalcanal', 'Honiara', 'Isabel', 'Makira-Ulawa', 'Malaita', 'Rennell and Bellona', 'Temotu', 'Western']);
const STAGES = Object.freeze({ idea: 'Just an idea', started: 'Started in a small way', running: 'Already running' });
const STATUSES = Object.freeze(['New', 'Reviewing', 'Shortlisted', 'Not now']);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Reads and checks a pitch. Returns { errors, data }: errors maps each field to a message for the form.
function readPitch(body) {
  const errors = {};
  const data = {};
  const field = (name, rule, message) => { try { data[name] = rule(); } catch { errors[name] = message; } };
  field('submitter_name', () => v.text(body.submitter_name, 'name', 120), 'Enter your name.');
  field('phone', () => v.text(body.phone || '', 'phone', 40, false), 'Enter a phone number of up to 40 characters.');
  field('email', () => {
    const email = v.text(body.email || '', 'email', 254, false).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error();
    return email || null;
  }, 'Enter a valid email address, or leave it empty.');
  if (!errors.phone && !errors.email && !data.phone && !data.email) errors.phone = 'Give us a phone number or an email so we can reach you.';
  field('province', () => v.choice(body.province, PROVINCES, 'province'), 'Choose your province.');
  field('community', () => v.text(body.community || '', 'village or community', 120, false), 'Use up to 120 characters for your village or community.');
  field('title', () => v.text(body.title, 'idea name', 120), 'Give your idea a short name.');
  field('idea', () => v.text(body.idea, 'idea', 2000), 'Tell us what the business would do (up to 2,000 characters).');
  field('customers', () => v.text(body.customers, 'customers', 1000), 'Tell us who would buy from the business.');
  field('needs', () => v.text(body.needs || '', 'needs', 1000, false), 'Use up to 1,000 characters for what you need.');
  field('startup_cost_sbd', () => v.number(body.startup_cost_sbd, 'start-up cost', { max: 10000000, optional: true }), 'Enter the start-up cost as a number in Solomon dollars, or leave it empty.');
  field('jobs_estimate', () => v.number(body.jobs_estimate, 'jobs', { max: 1000, integer: true, optional: true }), 'Enter the number of jobs as a whole number, or leave it empty.');
  field('stage', () => v.choice(body.stage, Object.keys(STAGES), 'stage'), 'Choose how far along the idea is.');
  field('pillar_id', () => (body.pillar_id ? v.choice(body.pillar_id, v.pillars, 'focus area') : null), 'Choose a focus area from the list.');
  field('experience', () => v.text(body.experience || '', 'experience', 1000, false), 'Use up to 1,000 characters for your experience.');
  if (body.consent !== 'yes') errors.consent = 'Please agree so we can store your idea and contact you.';
  return { errors, data };
}

// A short reference people can quote by phone (no easily confused letters or digits).
function newReference() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return `BP-${Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')}`;
}

async function submitPitch(db, body) {
  if (body.website) return { accepted: true }; // Honeypot: never store a pitch with the hidden field filled.
  const { errors, data } = readPitch(body);
  const first = Object.values(errors)[0];
  if (first) throw fail(first);
  const id = randomUUID();
  const reference = newReference();
  await db.transaction(async tx => {
    await tx('business_pitches').insert({ id, reference, ...data, privacy_notice_version: PRIVACY_NOTICE_VERSION, consented_at: new Date() });
    await audit(tx, null, 'pitch.created', 'business_pitch', id);
  });
  return { accepted: true, id, reference };
}

async function listPitches(db, status, search = '') {
  const query = db('business_pitches').orderBy('created_at', 'desc').limit(200)
    .select('id', 'reference', 'title', 'submitter_name', 'province', 'stage', 'status', 'created_at');
  if (STATUSES.includes(status)) query.where({ status });
  if (search) query.where(builder => builder.whereILike('title', `%${search}%`).orWhereILike('submitter_name', `%${search}%`).orWhereILike('province', `%${search}%`).orWhereILike('reference', `%${search}%`));
  return query;
}

async function pitchCounts(db) {
  const rows = await db('business_pitches').groupBy('status').select('status', db.raw('count(*)::int as count'));
  return Object.fromEntries(STATUSES.map(status => [status, rows.find(row => row.status === status)?.count || 0]));
}

async function reviewPitch(db, user, id, body) {
  v.uuid(id);
  const status = v.choice(body.status, STATUSES, 'status');
  const note = v.text(body.staff_note || '', 'staff note', 2000, false);
  const version = Number.parseInt(body.version, 10);
  return db.transaction(async tx => {
    const access=require('./access');const current=await access.current(tx,user);if(!access.can(current,'pitches.edit'))throw access.fail('Your role cannot review pitches.');
    const pitch = await tx('business_pitches').where({ id }).forUpdate().first();
    if (!pitch) throw fail('Pitch not found.', 404);
    if (pitch.version !== version) throw fail('Someone else updated this pitch. Refresh it and review the latest version.', 409);
    await tx('business_pitches').where({ id }).update({ status, staff_note: note, reviewed_by: user.id, reviewed_at: tx.fn.now(), version: pitch.version + 1 });
    await audit(tx, user.id, 'pitch.reviewed', 'business_pitch', id, { from: pitch.status, to: status });
  });
}

module.exports = { PROVINCES, STAGES, STATUSES, readPitch, submitPitch, listPitches, pitchCounts, reviewPitch };
