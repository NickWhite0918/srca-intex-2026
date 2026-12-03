// AI inquiry triage (brief: "classify each new inquiry by type, pillar, and likely value, flag spam, and suggest an
// owner. Staff can override, and overrides are logged to measure accuracy"). See docs/AI-TRIAGE.md.
// - The model is a small naive Bayes text classifier trained on labeled examples (src/triage-training.js). It runs
//   inside the app: no inquiry text is sent to an outside AI service, it costs nothing to run, and it can't be "down".
// - Every suggestion is internal and only advisory. Staff confirm or override it on the lead page; each override is
//   stored in triage_overrides so /admin/triage can report live accuracy. Nothing is sent to anyone outside SRCA.
// - Only the prediction is stored, never a copy of the message.
const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const access = require('./access');
const crm = require('./crm');
const relationships = require('./relationships');
const training = require('./triage-training');

const MODEL_VERSION = 'naive-bayes-2026-12-03';
const PILLARS = [...v.pillars, 'none'];
const VALUES = ['high', 'medium', 'low'];
const SPAM_THRESHOLD = 0.7;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const STOP = new Set(
  'a an the and or but if of to in on at by for with from as is are was were be been am i me my we our us you your it its this that these those there their they them he she his her would could can will shall should may might do does did have has had so not no yes please thank thanks hello hi dear about into over also just very more most some any all each how what when where who why which than then too up out'.split(
    ' ',
  ),
);

// Turns text into word features. Addresses, links and phone numbers become placeholder words.
function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+|www\.\S+/g, ' xurl ')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, ' xemail ')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, ' xphone ')
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP.has(word))
    .map((word) =>
      word.length > 4 && !word.endsWith('ss')
        ? word.replace(/ies$/, 'y').replace(/(ing|ed|es|s)$/, '')
        : word,
    );
}

// Multinomial naive Bayes with add-one smoothing. posterior() returns a probability for every label.
function naiveBayes(rows) {
  const labels = [...new Set(rows.map(([, label]) => label))];
  const docs = Object.fromEntries(labels.map((l) => [l, 0])),
    words = Object.fromEntries(labels.map((l) => [l, {}])),
    totals = Object.fromEntries(labels.map((l) => [l, 0]));
  const vocabulary = new Set();
  for (const [text, label] of rows) {
    docs[label]++;
    for (const word of tokens(text)) {
      words[label][word] = (words[label][word] || 0) + 1;
      totals[label]++;
      vocabulary.add(word);
    }
  }
  return {
    labels,
    posterior(text) {
      const known = tokens(text).filter((word) => vocabulary.has(word));
      const logs = labels.map(
        (l) =>
          Math.log(docs[l] / rows.length) +
          known.reduce(
            (sum, word) => sum + Math.log(((words[l][word] || 0) + 1) / (totals[l] + vocabulary.size)),
            0,
          ),
      );
      const top = Math.max(...logs),
        exps = logs.map((x) => Math.exp(x - top)),
        sum = exps.reduce((a, b) => a + b, 0);
      return Object.fromEntries(labels.map((l, i) => [l, exps[i] / sum]));
    },
  };
}
const typeModel = naiveBayes(training.examples.map(([text, type]) => [text, type]));
const pillarModel = naiveBayes(training.examples.map(([text, , pillar]) => [text, pillar]));
const spamModel = naiveBayes([
  ...training.ham.map((text) => [text, 'ok']),
  ...training.spam.map((text) => [text, 'spam']),
]);

// Combines the text model with what the person chose on the form (Bayes' rule: posterior × likelihood of that choice).
function combine(posterior, likelihood) {
  const scores = Object.fromEntries(
    Object.entries(posterior).map(([label, p]) => [label, p * likelihood(label)]),
  );
  const sum = Object.values(scores).reduce((a, b) => a + b, 0) || 1;
  const [label, score] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return { label, confidence: Math.round((score / sum) * 1000) / 1000 };
}
const SPAM_WORDS =
  /\b(seo|backlinks?|guest post|crypto|bitcoin|casino|followers|pharmacy|prescription|telegram|whatsapp me|guaranteed|claim your|you have won|inheritance|loan approved|lead generation|work from home|earn money)\b/i;

// Pure classification of one inquiry (no database). Used on every new inquiry and by the accuracy evaluation.
function classify({
  type,
  message,
  pillars = [],
  organization = '',
  organizationRole = '',
  program = '',
  giving = '',
  support = [],
}) {
  const text = [message, organization, organizationRole, program].join(' ');
  // Type: people sometimes choose "Other" or a near miss, so the form choice counts as strong but not certain evidence.
  const formType = v.types.includes(type) ? type : 'other';
  const typeResult = combine(typeModel.posterior(text), (label) =>
    formType === 'other' ? (label === 'other' ? 0.4 : 0.12) : label === formType ? 0.75 : 0.05,
  );
  // Pillar: one ticked focus area is good evidence; all three ticked says little.
  const chosen = pillars.filter((p) => v.pillars.includes(p));
  const pillarResult = combine(pillarModel.posterior(text), (label) =>
    !chosen.length || chosen.length === v.pillars.length
      ? 1
      : chosen.includes(label)
        ? 0.7 / chosen.length
        : label === 'none'
          ? 0.2
          : 0.1,
  );
  // Spam: the text model, plus clear signals such as several links or typical spam phrases.
  const spamReasons = [];
  let spamScore = spamModel.posterior(text).spam;
  const links = (String(message).match(/https?:\/\/|www\./g) || []).length;
  if (links >= 2) {
    spamScore = Math.max(spamScore, 0.9);
    spamReasons.push(`${links} links in the message`);
  }
  if (SPAM_WORDS.test(message)) {
    spamScore = Math.max(spamScore, 0.8);
    spamReasons.push('Typical spam wording');
  }
  if (spamScore >= SPAM_THRESHOLD && !spamReasons.length) spamReasons.push('Reads like marketing or spam');
  const isSpam = spamScore >= SPAM_THRESHOLD;
  // Likely value: a transparent points score staff can see and challenge.
  const reasons = [];
  let points = 0;
  const add = (n, reason) => {
    points += n;
    reasons.push(reason);
  };
  if (giving === 'Over USD 10,000') add(3, 'Giving range over USD 10,000');
  else if (giving === 'USD 1,000–10,000') add(2, 'Giving range USD 1,000–10,000');
  else if (giving === 'Under USD 1,000') add(1, 'Giving range under USD 1,000');
  else if (giving === 'Prefer to discuss') add(1, 'Wants to discuss a gift');
  if (typeResult.label === 'funder') add(2, 'Grant-making organization');
  else if (typeResult.label === 'business') add(1, 'Business partnership');
  else if (typeResult.label === 'donor') add(1, 'Wants to give');
  if (String(organization).trim()) add(1, 'Writes for an organization');
  if (
    /\b(grant|foundation|trust|multi-year|matching|match|sponsor\w*|corporate|monthly|recurring|annual|every year|hire|jobs?)\b/i.test(
      text,
    )
  )
    add(1, 'Mentions ongoing or institutional support');
  if (support.includes('funding')) add(1, 'Offers funding');
  if (support.includes('in-kind')) add(1, 'Offers goods or services in kind');
  const value = isSpam ? 'low' : points >= 5 ? 'high' : points >= 3 ? 'medium' : 'low';
  return {
    type: typeResult.label,
    typeConfidence: typeResult.confidence,
    pillar: pillarResult.label,
    pillarConfidence: pillarResult.confidence,
    value,
    valueReasons: isSpam ? ['Likely spam'] : reasons,
    spam: isSpam,
    spamScore: Math.round(spamScore * 1000) / 1000,
    spamReasons,
  };
}

// Suggests the staff member who already looks after the most leads of this type, else the one with the fewest open leads.
async function suggestOwner(db, type, contact) {
  if (contact?.owner_id) return { id: contact.owner_id, reason: 'Already looks after this lead' };
  const staff = await relationships.eligibleStaff(db);
  if (!staff.length) return { id: null, reason: 'No staff member can contact leads yet' };
  const loads = await db('contacts')
    .whereNull('archived_at')
    .whereIn(
      'owner_id',
      staff.map((s) => s.id),
    )
    .groupBy('owner_id')
    .select(
      'owner_id',
      db.raw('count(*) filter (where type = ?)::int as same', [type]),
      db.raw("count(*) filter (where status <> 'Closed')::int as open"),
    );
  const ranked = staff
    .map((s) => ({ ...s, same: 0, open: 0, ...loads.find((l) => l.owner_id === s.id) }))
    .sort((a, b) => b.same - a.same || a.open - b.open || a.display_name.localeCompare(b.display_name));
  const best = ranked[0];
  return {
    id: best.id,
    reason: best.same
      ? `Already looks after ${best.same} ${best.same === 1 ? 'lead' : 'leads'} of this type`
      : `Has the fewest open leads (${best.open})`,
  };
}

// Called inside submitInquiry's transaction. A savepoint keeps any triage problem from losing the inquiry.
async function record(tx, input) {
  try {
    await tx.transaction(async (sp) => {
      const result = classify(input);
      const owner = result.spam
        ? { id: null, reason: 'Possible spam, so no owner is suggested' }
        : await suggestOwner(sp, result.type, input.contact);
      await sp('inquiry_triage').insert({
        inquiry_id: input.inquiryId,
        contact_id: input.contact.id,
        model_version: MODEL_VERSION,
        predicted_type: result.type,
        type_confidence: result.typeConfidence,
        predicted_pillar: result.pillar,
        pillar_confidence: result.pillarConfidence,
        predicted_value: result.value,
        value_reasons: JSON.stringify(result.valueReasons),
        predicted_spam: result.spam,
        spam_score: result.spamScore,
        spam_reasons: JSON.stringify(result.spamReasons),
        suggested_owner_id: owner.id,
        owner_reason: owner.reason,
      });
    });
  } catch (error) {
    console.error(JSON.stringify({ event: 'triage.failed', code: error.code || error.name }));
  }
}

// The latest inquiry's triage for a lead page, with names for the suggested and chosen owners.
async function forContact(db, contactId) {
  return db('inquiry_triage as t')
    .leftJoin('staff_users as s', 's.id', 't.suggested_owner_id')
    .leftJoin('staff_users as f', 'f.id', 't.final_owner_id')
    .leftJoin('staff_users as r', 'r.id', 't.reviewed_by')
    .where('t.contact_id', contactId)
    .orderBy('t.created_at', 'desc')
    .select(
      't.*',
      's.display_name as suggested_owner_name',
      'f.display_name as final_owner_name',
      'r.display_name as reviewer_name',
    )
    .first();
}

// Staff confirm or override the suggestion. Overrides are logged per field; the chosen type and owner update the lead.
async function review(db, actor, contactId, inquiryId, body) {
  const id = v.uuid(contactId);
  const decision = {
    type: v.choice(body.type, v.types, 'type'),
    pillar: v.choice(body.pillar, PILLARS, 'focus area'),
    value: v.choice(body.value, VALUES, 'likely value'),
    spam: body.spam === 'yes',
    owner: body.owner_id ? v.uuid(body.owner_id) : null,
  };
  return db.transaction(async (tx) => {
    const current = await access.current(tx, actor);
    if (!access.can(current, 'crm.edit')) throw fail('Your role does not allow this action.', 403);
    await access.contactAccess(tx, current, id, true, 'crm.edit');
    // Lock and compare both records before applying any part of the decision.
    const contact = await tx('contacts').where({ id }).forUpdate().first();
    if (contact.archived_at) throw fail('Restore this lead before reviewing triage.', 409);
    const row = await tx('inquiry_triage')
      .where({ inquiry_id: v.uuid(inquiryId), contact_id: id })
      .forUpdate()
      .first();
    if (!row) throw fail('This inquiry has no triage suggestion. Refresh the page.', 404);
    if (Number(body.version) !== row.version || Number(body.contact_version) !== contact.version)
      throw fail('This lead or triage decision changed. Refresh and review the latest details.', 409);
    const canAssign = access.can(current, 'crm.assign');
    if (!canAssign && decision.owner !== contact.owner_id)
      throw fail('Your role cannot change the owner. Keep the current owner or ask a CRM manager.', 403);
    const predicted = {
      type: row.predicted_type,
      pillar: row.predicted_pillar,
      value: row.predicted_value,
      spam: row.predicted_spam,
      owner: row.suggested_owner_id,
    };
    const overridden = Object.keys(predicted).filter(
      (field) => (predicted[field] ?? null) !== (decision[field] ?? null),
    );
    const nextVersion = row.version + 1;
    if (canAssign) await crm.assignOwnerInTransaction(tx, current, contact, decision.owner);
    if (contact.type !== decision.type) {
      await tx('contacts')
        .where({ id })
        .update({ type: decision.type, version: tx.raw('version + 1'), updated_at: tx.fn.now() });
      await audit(tx, actor.id, 'crm.type-changed-by-triage', 'contact', id, {
        from: contact.type,
        to: decision.type,
      });
    }
    await tx('inquiry_triage')
      .where({ inquiry_id: row.inquiry_id })
      .update({
        final_type: decision.type,
        final_pillar: decision.pillar,
        final_value: decision.value,
        final_spam: decision.spam,
        final_owner_id: decision.owner,
        reviewed_by: actor.id,
        reviewed_at: tx.fn.now(),
        version: nextVersion,
      });
    await tx('triage_reviews').insert({
      id: randomUUID(),
      inquiry_id: row.inquiry_id,
      version: nextVersion,
      staff_id: actor.id,
      decision: JSON.stringify(decision),
    });
    if (overridden.length)
      await tx('triage_overrides').insert(
        overridden.map((field) => ({
          id: randomUUID(),
          inquiry_id: row.inquiry_id,
          field,
          review_version: nextVersion,
          predicted: predicted[field] == null ? null : String(predicted[field]),
          chosen: decision[field] == null ? null : String(decision[field]),
          staff_id: actor.id,
        })),
      );
    await audit(tx, actor.id, 'triage.reviewed', 'inquiry', row.inquiry_id, {
      overridden,
      version: nextVersion,
    });
    return { assigned: canAssign && decision.owner !== contact.owner_id };
  });
}

// Live accuracy: how often staff kept each suggestion, from every reviewed inquiry.
async function accuracy(db, actor) {
  const permitted = () => access.scopeContacts(db('contacts as c').select('c.id'), db, actor);
  const totals = await db('inquiry_triage')
    .whereIn('contact_id', permitted())
    .select(
      db.raw(` count(*)::int AS triaged, count(reviewed_at)::int AS reviewed,
      count(*) FILTER (WHERE predicted_spam)::int AS flagged,
      count(*) FILTER (WHERE reviewed_at IS NOT NULL AND final_type = predicted_type)::int AS type,
      count(*) FILTER (WHERE reviewed_at IS NOT NULL AND final_pillar = predicted_pillar)::int AS pillar,
      count(*) FILTER (WHERE reviewed_at IS NOT NULL AND final_value = predicted_value)::int AS value,
      count(*) FILTER (WHERE reviewed_at IS NOT NULL AND final_spam = predicted_spam)::int AS spam,
      count(*) FILTER (WHERE reviewed_at IS NOT NULL AND final_owner_id IS NOT DISTINCT FROM suggested_owner_id)::int AS owner
    `),
    )
    .first();
  const overrides = await db('triage_overrides as o')
    .leftJoin('staff_users as u', 'u.id', 'o.staff_id')
    .leftJoin('inquiry_triage as t', 't.inquiry_id', 'o.inquiry_id')
    .whereIn('t.contact_id', permitted())
    .select(
      'o.field',
      'o.predicted',
      'o.chosen',
      'o.created_at',
      'u.display_name as staff_name',
      't.contact_id',
    )
    .orderBy('o.created_at', 'desc')
    .limit(25);
  const names = Object.fromEntries(
    (await db('staff_users').select('id', 'display_name')).map((s) => [s.id, s.display_name]),
  );
  return {
    totals,
    overrides: overrides.map((o) =>
      o.field === 'owner'
        ? {
            ...o,
            predicted: names[o.predicted] || (o.predicted ? 'Removed staff member' : 'Nobody'),
            chosen: names[o.chosen] || (o.chosen ? 'Removed staff member' : 'Nobody'),
          }
        : o,
    ),
  };
}

const LABELS = {
  type: {
    donor: 'Donor',
    funder: 'Funder',
    university: 'University',
    business: 'Business',
    volunteer: 'Volunteer',
    other: 'Other',
  },
  pillar: {
    education: 'Education',
    'basic-needs': 'Basic needs',
    'job-creation': 'Job creation',
    none: 'General',
  },
  value: { high: 'High', medium: 'Medium', low: 'Low' },
  spam: { true: 'Spam', false: 'Not spam' },
};
module.exports = {
  classify,
  record,
  forContact,
  review,
  accuracy,
  suggestOwner,
  tokens,
  MODEL_VERSION,
  PILLARS,
  VALUES,
  LABELS,
  SPAM_THRESHOLD,
};
