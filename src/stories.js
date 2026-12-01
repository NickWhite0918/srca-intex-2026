const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const { PUBLICATION_CONSENT_VERSION } = require('./privacy');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function readConsent(body) {
  const personName = v.text(body.person_name, 'person who gave consent', 120);
  if (body.consent_confirmed !== 'yes') throw fail('Confirm that this person or their guardian agreed to public story sharing.');
  const isChild = body.subject_is_child === 'yes';
  const guardianConsent = body.guardian_consent === 'yes';
  if (isChild && !guardianConsent) throw fail('A parent or guardian must consent before a child’s story can be shared.');
  if (!isChild && guardianConsent) throw fail('Choose that the person is a child to record guardian consent.');
  const at = new Date(body.consented_at);
  if (Number.isNaN(at.valueOf()) || at > new Date(Date.now() + 86400000)) throw fail('Enter a valid consent date.');
  const consenter = v.text(body.consented_by || (isChild ? '' : personName), 'person who gave consent', 120);
  return { personName, consentedBy: consenter, subjectIsChild: isChild, guardianConsent, consentedAt: at.toISOString() };
}

function readStory(body) {
  const entryId = v.uuid(body.entry_id);
  const title = v.text(body.title, 'story title', 160);
  const text = v.text(body.body, 'story', 5000);
  if (title.length < 3 || text.length < 20) throw fail('Add a title and a story of at least 20 characters.');
  return { entryId, title, body: text, consent: readConsent(body) };
}

async function createStory(db, actor, body) {
  const data = readStory(body);
  const id = randomUUID();
  await db.transaction(async tx => {
    const entry = await tx('field_entries').where({ id: data.entryId, status: 'approved' }).first();
    if (!entry) throw fail('Choose an approved field entry for this story.', 409);
    await tx('stories').insert({ id, entry_id: data.entryId, title: data.title, body: data.body, created_by: actor.id });
    await tx('story_consents').insert({ id: randomUUID(), story_id: id,
      ...consentRow(data.consent, actor.id) });
    await audit(tx, actor.id, 'story.created', 'story', id);
  });
  return id;
}

function consentRow(consent, actorId) {
  return { person_name: consent.personName, consented_by: consent.consentedBy,
    subject_is_child: consent.subjectIsChild, guardian_consent: consent.guardianConsent,
    consented_at: consent.consentedAt, publication_consent_version: PUBLICATION_CONSENT_VERSION, recorded_by: actorId };
}

async function addStoryConsent(db, actor, id, body) {
  v.uuid(id);
  const consent = readConsent(body);
  await db.transaction(async tx => {
    const story = await tx('stories').where({ id }).forUpdate().first();
    if (!story || story.status !== 'pending') throw fail('Consent can only be added while the story is pending review.', 409);
    await tx('story_consents').insert({ id: randomUUID(), story_id: id, ...consentRow(consent, actor.id) });
    await audit(tx, actor.id, 'story.consent-recorded', 'story', id, { subjectIsChild: consent.subjectIsChild });
  });
}

async function approveStory(db, actor, id) {
  v.uuid(id);
  return db.transaction(async tx => {
    const story = await tx('stories').where({ id }).forUpdate().first();
    if (!story) throw fail('Story not found.', 404);
    if (story.status !== 'pending') throw fail('Only a pending story can be approved.', 409);
    const consent = await tx('story_consents').where({ story_id: id }).first();
    const withdrawn = await tx('story_consents').where({ story_id: id }).whereNotNull('withdrawn_at').first();
    if (!consent || withdrawn || (consent.subject_is_child && !consent.guardian_consent)) throw fail('Active consent, including guardian consent for a child, is required before publishing.', 409);
    await tx('stories').where({ id }).update({ status: 'approved', reviewed_by: actor.id, reviewed_at: tx.fn.now() });
    await audit(tx, actor.id, 'story.approved', 'story', id);
  });
}

async function rejectStory(db, actor, id) {
  v.uuid(id);
  await db.transaction(async tx => {
    const story = await tx('stories').where({ id }).forUpdate().first();
    if (!story || story.status !== 'pending') throw fail('Pending story not found.', 404);
    await tx('stories').where({ id }).update({ status: 'rejected', reviewed_by: actor.id, reviewed_at: tx.fn.now() });
    await audit(tx, actor.id, 'story.rejected', 'story', id);
  });
}

async function withdrawStoryConsent(db, actor, consentId) {
  v.uuid(consentId);
  return db.transaction(async tx => {
    const consent = await tx('story_consents').where({ id: consentId }).forUpdate().first();
    if (!consent) throw fail('Story consent not found.', 404);
    if (consent.withdrawn_at) return consent.story_id;
    await tx('story_consents').where({ id: consentId }).update({ withdrawn_at: tx.fn.now(), withdrawn_by: actor.id });
    await audit(tx, actor.id, 'story.consent-withdrawn', 'story', consent.story_id, { consentId });
    return consent.story_id;
  });
}

async function publicStories(db) {
  return db('stories as s')
    .join('field_entries as e', 'e.id', 's.entry_id')
    .join('initiatives as i', 'i.id', 'e.initiative_id')
    .where({ 's.status': 'approved', 'e.status': 'approved', 'i.active': true })
    .whereExists(db('story_consents as active').whereRaw('active.story_id = s.id').whereNull('active.withdrawn_at'))
    .whereNotExists(db('story_consents as revoked').whereRaw('revoked.story_id = s.id').whereNotNull('revoked.withdrawn_at'))
    .select('s.id', 's.title', 's.body', 's.created_at', 'i.name as initiative_name', 'i.slug')
    .orderBy('s.created_at', 'desc').limit(50);
}

module.exports = { readStory, readConsent, createStory, addStoryConsent, approveStory, rejectStory, withdrawStoryConsent, publicStories, fail };
