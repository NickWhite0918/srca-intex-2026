// Staff content publishing: drafts, review, publishing and version history for public page sections,
// business profiles and stories. Every save is a new numbered revision (content_revisions); nothing is
// overwritten, so any earlier version can be inspected and restored as a new draft.
//
// Workflow: draft -> in_review -> published (the previous published revision becomes retired).
// - Viewers can read drafts and history but never change them.
// - Editors and admins save drafts, submit them for review, send them back, publish and restore.
// - An editor cannot publish a revision they wrote: another editor or an admin must review it.
//   Admins may publish their own work (recorded in the audit log like every other step).
// - Stories need recorded consent to publish, and their photo must pass the same approval and consent
//   checks as every other public photo (publicPhotos), both when publishing and every time it is shown.
const access=require('./access');
async function authorized(tx,user,key){const current=await access.current(tx,user);if(!access.can(current,key))throw fail('Your role does not allow this content action.',403);return current;}
const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const { readAdjustments } = require('./site-photos');
const { publicPhotos, fail } = require('./services');
const content = require('./content');
const { PUBLICATION_CONSENT_VERSION } = require('./privacy');

// Editable page sections and photo slots are defined in src/site-sections.js.
const { SECTIONS: PAGE_SECTIONS, PHOTO_SLOTS, applyContent, wordingFor } = require('./site-sections');
const KIND_LABELS = Object.freeze({ page: 'Page section', business: 'Business profile', story: 'Story', photo: 'Page photo' });
const STATE_LABELS = Object.freeze({ draft: 'Draft', in_review: 'In review', published: 'Published', retired: 'Earlier version' });

const slugify = text => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'story';

// Reads the editable fields for one kind of content. Returns { errors, fields } like the public forms.
// For photos, the image's storage key never comes from the form: only the upload handler supplies it
// (options.objectKey), so a request can't point a page photo at another stored file.
function readFields(kind, key, body, options = {}) {
  const errors = {};
  const fields = {};
  const field = (name, rule, message) => { try { fields[name] = rule(); } catch { errors[name] = message; } };
  if (kind === 'page') {
    for (const f of PAGE_SECTIONS[key].fields) {
      const what = f.label.toLowerCase();
      field(f.name, () => {
        // A field the form didn't send keeps its current text; one sent empty is checked like any other.
        const sent = body[f.name] === undefined ? (options.previous?.[f.name] ?? f.default ?? '') : body[f.name];
        const value = v.text(sent ?? '', what, f.max, !f.optional);
        if (f.email && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error();
        if (f.amount && !(/^\d{1,6}$/.test(value.replace(/[$,\s]/g, '')) && Number(value.replace(/[$,\s]/g, '')) >= 1 && Number(value.replace(/[$,\s]/g, '')) <= 100000)) throw new Error();
        if (f.amount) return String(Number(value.replace(/[$,\s]/g, '')));
        return f.email ? value.toLowerCase() : value;
      }, f.amount ? `Enter the ${what} as whole dollars from 1 to 100,000, for example 150.` : f.email ? `Enter a valid email for ${what}, or leave it empty.` : f.optional ? `Use up to ${f.max.toLocaleString('en-US')} characters for ${what}.` : `Enter the ${what} (up to ${f.max.toLocaleString('en-US')} characters).`);
    }
  } else if (kind === 'photo') {
    // The original and the cropped photo are produced by the server (src/site-photos.js); only the
    // description, focus point and zoom come from the form.
    field('alt', () => v.text(body.alt, 'alt text', 300), 'Describe the photo for people who can’t see it (up to 300 characters).');
    Object.assign(fields, readAdjustments(body));
    fields.source_key = options.sourceKey ?? options.previous?.source_key ?? '';
    if (options.objectKey) fields.object_key = options.objectKey;
    else errors.photo = 'We couldn’t prepare the photo. Please try again.';
  } else if (kind === 'business') {
    field('summary', () => v.text(body.summary, 'summary', 400), 'Enter a short summary of up to 400 characters.');
    field('description', () => v.text(body.description || '', 'description', 3000, false), 'Use up to 3,000 characters for the description.');
  } else {
    field('entry_id', () => body.entry_id ? v.uuid(body.entry_id) : '', 'Choose an approved field entry, or leave it unlinked.');
    field('title', () => v.text(body.title, 'title', 120), 'Give the story a title of up to 120 characters.');
    field('summary', () => v.text(body.summary, 'summary', 300), 'Enter a one- or two-sentence summary (up to 300 characters).');
    field('body', () => v.text(body.body, 'story', 6000), 'Write the story (up to 6,000 characters).');
    field('pillar_id', () => (body.pillar_id ? v.choice(body.pillar_id, v.pillars, 'focus area') : ''), 'Choose a focus area from the list.');
    field('photo_id', () => (body.photo_id ? v.uuid(body.photo_id) : ''), 'Choose a photo from the list, or no photo.');
  }
  return { errors, fields };
}

function readStoryConsent(body) {
  if(body.consent_confirmed!=='yes')throw fail('Confirm permission for public story sharing.');
  const personName = v.text(body.person_name, 'person who gave consent', 120);
  const subjectIsChild = body.subject_is_child === 'yes';
  const guardianConsent = body.guardian_consent === 'yes';
  if (subjectIsChild && !guardianConsent) throw fail('A parent or guardian must consent before a child’s story can be shared.');
  if (!subjectIsChild && guardianConsent) throw fail('Mark the person as a child when recording guardian consent.');
  const consentedBy = v.text(body.consented_by || (subjectIsChild ? '' : personName), 'person who gave consent', 120);
  const at = new Date(body.consented_at);
  if (Number.isNaN(at.valueOf()) || at > new Date(Date.now() + 86400000)) throw fail('Enter a valid consent date.');
  return { personName, subjectIsChild, guardianConsent, consentedBy, consentedAt: at.toISOString() };
}

async function storyHasActiveConsent(db, itemId) {
  const active = await db('story_consents').where({ content_item_id: itemId }).whereNull('withdrawn_at').first();
  const withdrawn = await db('story_consents').where({ content_item_id: itemId }).whereNotNull('withdrawn_at').first();
  return Boolean(active) && !withdrawn;
}

async function addStoryConsent(db, user, itemId, body) {
  const consent = readStoryConsent(body);
  await db.transaction(async tx => {
    user=await authorized(tx,user,"content.edit");
    const item = await tx('content_items').where({ id: itemId, kind: 'story' }).forUpdate().first();
    if (!item) throw fail('Story not found.', 404);
    await tx('story_consents').insert({ id: randomUUID(), content_item_id: item.id, person_name: consent.personName,
      consented_by: consent.consentedBy, subject_is_child: consent.subjectIsChild, guardian_consent: consent.guardianConsent,
      consented_at: consent.consentedAt, publication_consent_version: PUBLICATION_CONSENT_VERSION, recorded_by: user.id });
    await audit(tx, user.id, 'story.consent-recorded', 'content_item', item.id, { subjectIsChild: consent.subjectIsChild });
  });
}

async function withdrawStoryConsent(db, user, consentId) {
  v.uuid(consentId);
  await db.transaction(async tx => {
    user=await authorized(tx,user,"content.edit");
    const consent = await tx('story_consents').where({ id: consentId }).forUpdate().first();
    if (!consent) throw fail('Story consent not found.', 404);
    if (!consent.withdrawn_at) await tx('story_consents').where({ id: consent.id }).update({ withdrawn_at: tx.fn.now(), withdrawn_by: user.id });
    await audit(tx, user.id, 'story.consent-withdrawn', 'content_item', consent.content_item_id, { consentId });
  });
}

// Story fields that are private to staff and never sent to public pages.
const publicStoryFields = fields => ({ title: fields.title, summary: fields.summary, body: fields.body, pillar_id: fields.pillar_id, photo_id: fields.photo_id });

async function lockItem(tx, id, version, user) {
  v.uuid(id);
  const item = await tx('content_items').where({ id }).forUpdate().first();
  if (!item) throw fail('Content not found.', 404);
  if (PAGE_SECTIONS[item.key]?.adminOnly && user?.role !== 'admin') throw fail('Only Admin can change staff-interface wording.',403);
  if (item.version !== Number.parseInt(version, 10)) throw fail('Someone else changed this content. Refresh the page and review the latest version.', 409);
  return item;
}
const touch = (tx, item) => tx('content_items').where({ id: item.id }).update({ version: item.version + 1, updated_at: tx.fn.now() });
const latestRevision = (tx, itemId) => tx('content_revisions').where({ item_id: itemId }).orderBy('number', 'desc').first();

// Finds the content item for a page section or business, creating it on first edit.
async function itemFor(tx, user, kind, key) {
  if (PAGE_SECTIONS[key]?.adminOnly && user.role !== 'admin') throw fail('Only Admin can change staff-interface wording.',403);
  const existing = await tx('content_items').where({ kind, key }).first();
  if (existing) return existing;
  let label, initiativeId = null;
  if (kind === 'page') {
    if (!PAGE_SECTIONS[key]) throw fail('Choose a page section from the list.', 404);
    label = PAGE_SECTIONS[key].label;
  } else if (kind === 'business') {
    const business = await tx('initiatives').where({ slug: key, kind: 'business' }).first();
    if (!business) throw fail('Choose a business from the list.', 404);
    label = business.name; initiativeId = business.id;
  } else if (kind === 'photo') {
    if (!PHOTO_SLOTS[key]) throw fail('Choose a page photo from the list.', 404);
    label = PHOTO_SLOTS[key].label;
  } else throw fail('Content not found.', 404);
  const item = { id: randomUUID(), kind, key, label, initiative_id: initiativeId, created_by: user.id };
  await tx('content_items').insert(item).onConflict(['kind', 'key']).ignore();
  return tx('content_items').where({ kind, key }).first();
}

// Saves a new draft revision. `version` is the item version the editor started from (0 for a new item).
async function saveDraft(db, user, { itemId, kind, key }, body, options = {}) {
  return db.transaction(async tx => {
    user=await authorized(tx,user,"content.edit");
    let item;
    if (itemId) item = await lockItem(tx, itemId, body.version, user);
    else {
      if (kind === 'story') {
        const { errors } = readFields('story', null, body);
        if (errors.title) throw fail(errors.title);
        key = slugify(body.title);
        if (await tx('content_items').where({ kind: 'story', key }).first()) key = `${key}-${randomUUID().slice(0, 6)}`;
        item = { id: randomUUID(), kind, key, label: body.title.trim().slice(0, 120), created_by: user.id };
        await tx('content_items').insert(item);
        item = await tx('content_items').where({ id: item.id }).forUpdate().first();
      } else {
        // A section or business that was never edited starts at version 1, which is what its editor form sends.
        item = await itemFor(tx, user, kind, key);
        item = await lockItem(tx, item.id, body.version, user);
      }
    }
    const latest = await latestRevision(tx, item.id);
    const { errors, fields } = readFields(item.kind, item.key, body, { objectKey: options.objectKey, sourceKey: options.sourceKey, previous: latest?.fields });
    const first = Object.values(errors)[0];
    if (first) throw Object.assign(fail(first), { fieldErrors: errors });
    const revision = { id: randomUUID(), item_id: item.id, number: (latest?.number || 0) + 1, fields: JSON.stringify(fields), change_note: v.text(body.change_note || '', 'change note', 300, false), created_by: user.id };
    await tx('content_revisions').insert(revision);
    if (item.kind === 'story' && fields.title !== item.label) await tx('content_items').where({ id: item.id }).update({ label: fields.title });
    await touch(tx, item);
    await audit(tx, user.id, 'content.draft_saved', 'content_item', item.id, { number: revision.number });
    return { itemId: item.id, number: revision.number, version: item.version + 1 };
  });
}

// Moves the newest revision between review states. Only the newest revision can be reviewed, so an older
// draft can never be published over newer work.
async function changeState(db, user, itemId, body, action) {
  return db.transaction(async tx => {
    user=await authorized(tx,user,action==='submit'?'content.edit':'content.publish');
    const item = await lockItem(tx, itemId, body.version, user);
    const revision = await latestRevision(tx, item.id);
    const number = Number.parseInt(body.number, 10);
    if (!revision || revision.number !== number) throw fail('A newer version exists. Review the latest version first.', 409);
    if (action === 'submit') {
      if (revision.state !== 'draft') throw fail('Only a draft can be sent for review.', 409);
      await tx('content_revisions').where({ id: revision.id }).update({ state: 'in_review', submitted_by: user.id, submitted_at: tx.fn.now() });
    } else if (action === 'send_back') {
      if (revision.state !== 'in_review') throw fail('Only a version in review can be sent back.', 409);
      await tx('content_revisions').where({ id: revision.id }).update({ state: 'draft', submitted_by: null, submitted_at: null });
    } else if (action === 'publish' || action === 'publish_direct') {
      // Admins may publish a draft in one step ("Save and publish now"); everyone else needs review first.
      if (action === 'publish_direct' ? user.role !== 'admin' : revision.state !== 'in_review') throw fail(action === 'publish_direct' ? 'Only admins can publish without review.' : 'Send this draft for review before publishing it.', action === 'publish_direct' ? 403 : 409);
      if (!['draft', 'in_review'].includes(revision.state)) throw fail('This version can’t be published.', 409);
      if (user.role !== 'admin' && revision.created_by === user.id) throw fail('Another editor or an admin needs to review and publish your draft.', 403);
      if (item.kind === 'story') {
        if(revision.fields.entry_id&&!await tx('field_entries as e').join('initiatives as i','i.id','e.initiative_id').where({'e.id':revision.fields.entry_id,'e.status':'approved','e.is_demo':false,'i.active':true}).first())throw fail('The linked field entry must be approved and its project active.',409);
        if (!(await storyHasActiveConsent(tx, item.id))) throw fail('Active recorded consent is required before publishing this story.', 409);
        if (revision.fields.photo_id && !(await publicPhotos(tx, revision.fields.photo_id)).length) throw fail('This photo is not approved for public use, or its consent was withdrawn. Choose another photo or no photo.', 409);
      }
      if (item.published_revision_id) await tx('content_revisions').where({ id: item.published_revision_id }).update({ state: 'retired' });
      await tx('content_revisions').where({ id: revision.id }).update({ state: 'published', published_by: user.id, published_at: tx.fn.now() });
      await tx('content_items').where({ id: item.id }).update({ published_revision_id: revision.id });
    } else throw fail('Choose a valid action.');
    await touch(tx, item);
    await audit(tx, user.id, `content.${action === 'send_back' ? 'sent_back' : action === 'submit' ? 'submitted' : 'published'}`, 'content_item', item.id, { number, ...(action === 'publish_direct' ? { without_review: true } : {}) });
  });
}

// Takes published content offline. Page sections fall back to their default text; stories and business
// profile changes stop showing. The revision stays in the history.
async function unpublish(db, user, itemId, body) {
  return db.transaction(async tx => {
    user=await authorized(tx,user,"content.publish");
    const item = await lockItem(tx, itemId, body.version, user);
    if (!item.published_revision_id) throw fail('This content is not published.', 409);
    await tx('content_revisions').where({ id: item.published_revision_id }).update({ state: 'retired' });
    await tx('content_items').where({ id: item.id }).update({ published_revision_id: null });
    await touch(tx, item);
    await audit(tx, user.id, 'content.unpublished', 'content_item', item.id);
  });
}

// Restores an earlier version by copying it into a new draft. History is never rewritten.
async function restore(db, user, itemId, body) {
  return db.transaction(async tx => {
    user=await authorized(tx,user,"content.edit");
    const item = await lockItem(tx, itemId, body.version, user);
    const number = Number.parseInt(body.number, 10);
    const source = await tx('content_revisions').where({ item_id: item.id, number }).first();
    if (!source) throw fail('Version not found.', 404);
    const latest = await latestRevision(tx, item.id);
    const revision = { id: randomUUID(), item_id: item.id, number: latest.number + 1, fields: JSON.stringify(source.fields), change_note: `Restored from version ${number}`, restored_from: number, created_by: user.id };
    await tx('content_revisions').insert(revision);
    await touch(tx, item);
    await audit(tx, user.id, 'content.restored', 'content_item', item.id, { from: number, number: revision.number });
    return revision.number;
  });
}

// Staff list: every page section and business (edited or not) plus every story.
async function listContent(db, user) {
  const items = await db('content_items as c').leftJoin('content_revisions as p', 'p.id', 'c.published_revision_id')
    .select('c.*', 'p.number as published_number', 'p.published_at',
      db.raw('(SELECT row_to_json(r) FROM (SELECT number, state, created_at FROM content_revisions WHERE item_id = c.id ORDER BY number DESC LIMIT 1) r) as latest'));
  const byKey = Object.fromEntries(items.map(item => [`${item.kind}:${item.key}`, item]));
  const businesses = await db('initiatives').where({ kind: 'business' }).orderBy('name').select('slug', 'name', 'active');
  return {
    pages: Object.entries(PAGE_SECTIONS).filter(([,section])=>!section.adminOnly||user?.role==='admin').map(([key, section]) => ({ key, ...section, item: byKey[`page:${key}`] || null })),
    photos: Object.entries(PHOTO_SLOTS).map(([key, slot]) => ({ key, ...slot, item: byKey[`photo:${key}`] || null })),
    businesses: businesses.map(business => ({ ...business, item: byKey[`business:${business.slug}`] || null })),
    stories: items.filter(item => item.kind === 'story').sort((a, b) => b.updated_at - a.updated_at),
  };
}

async function getContent(db, id, user) {
  v.uuid(id);
  const item = await db('content_items').where({ id }).first();
  if (!item) return null;
  if(PAGE_SECTIONS[item.key]?.adminOnly && user?.role!=='admin')throw fail('Only Admin can view staff-interface wording drafts.',403);
  const revisions = await db('content_revisions as r').join('staff_users as u', 'u.id', 'r.created_by')
    .leftJoin('staff_users as s', 's.id', 'r.submitted_by').leftJoin('staff_users as p', 'p.id', 'r.published_by')
    .where('r.item_id', id).orderBy('r.number', 'desc')
    .select('r.*', 'u.display_name as author', 's.display_name as submitter', 'p.display_name as publisher');
  return { item, revisions, latest: revisions[0] || null, published: revisions.find(r => r.id === item.published_revision_id) || null };
}

// Defaults shown in the editor before the first draft: the text the public page shows today.
async function defaultsFor(db, kind, key) {
  if (kind === 'page') return Object.fromEntries(PAGE_SECTIONS[key].fields.map(f => [f.name, f.default]));
  if (kind === 'photo') return { object_key: '', alt: content.photos[PHOTO_SLOTS[key].altKey]?.alt || '' };
  if (kind === 'business') { const business = await db('initiatives').where({ slug: key, kind: 'business' }).first(); return business ? require('./business-copy').businessCopy(business) : null; }
  return { entry_id: '', title: '', summary: '', body: '', pillar_id: '', photo_id: '' };
}

// ---- Public reads: only published revisions, plus an optional staff preview of one unpublished revision.

// Published page-section text, keyed by section, with defaults for sections never edited.
async function pageCopy(db, preview) {
  const rows = await db('content_items as c').join('content_revisions as r', 'r.id', 'c.published_revision_id').where('c.kind', 'page').select('c.key', 'r.fields');
  const copy = Object.fromEntries(Object.entries(PAGE_SECTIONS).map(([key, section]) => [key, Object.fromEntries(section.fields.map(f => [f.name, f.default]))]));
  rows.forEach(row => { if (copy[row.key]) Object.assign(copy[row.key], row.fields); });
  if (preview?.kind === 'page' && copy[preview.key]) Object.assign(copy[preview.key], preview.fields);
  return copy;
}

// Published business profile text, keyed by initiative id.
async function businessProfiles(db, preview) {
  const rows = await db('content_items as c').join('content_revisions as r', 'r.id', 'c.published_revision_id').where('c.kind', 'business').select('c.initiative_id', 'r.fields');
  const profiles = Object.fromEntries(rows.map(row => [row.initiative_id, row.fields]));
  if (preview?.kind === 'business') profiles[preview.initiative_id] = preview.fields;
  return profiles;
}

// A story's photo is shown only while it still passes the public photo checks.
async function withPhoto(db, story) {
  const photo = story.photo_id ? (await publicPhotos(db, story.photo_id))[0] : null;
  return { ...story, photo: photo ? { id: photo.id, alt: photo.alt_text } : null };
}
async function storyEntryVisible(db,fields){return !fields.entry_id||Boolean(await db('field_entries as e').join('initiatives as i','i.id','e.initiative_id').where({'e.id':fields.entry_id,'e.status':'approved','e.is_demo':false,'i.active':true}).first());}
async function publishedStories(db) {
  const rows = await db('content_items as c').join('content_revisions as r', 'r.id', 'c.published_revision_id').where('c.kind', 'story').orderBy('r.published_at', 'desc')
    .whereExists(db('story_consents as active').whereRaw('active.content_item_id = c.id').whereNull('active.withdrawn_at'))
    .whereNotExists(db('story_consents as revoked').whereRaw('revoked.content_item_id = c.id').whereNotNull('revoked.withdrawn_at'))
    .select('c.key', 'r.fields', 'r.published_at');
  const visible=[];for(const row of rows)if(await storyEntryVisible(db,row.fields))visible.push(await withPhoto(db,{key:row.key,published_at:row.published_at,...publicStoryFields(row.fields)}));return visible;
}
async function publishedStory(db, key, preview) {
  if (preview?.kind === 'story' && preview.key === key) return withPhoto(db, { key, published_at: null, ...publicStoryFields(preview.fields) });
  const row = await db('content_items as c').join('content_revisions as r', 'r.id', 'c.published_revision_id').where({ 'c.kind': 'story', 'c.key': key })
    .whereExists(db('story_consents as active').whereRaw('active.content_item_id = c.id').whereNull('active.withdrawn_at'))
    .whereNotExists(db('story_consents as revoked').whereRaw('revoked.content_item_id = c.id').whereNotNull('revoked.withdrawn_at'))
    .select('c.key', 'r.fields', 'r.published_at').first();
  return row && await storyEntryVisible(db,row.fields) ? withPhoto(db, { key: row.key, published_at: row.published_at, ...publicStoryFields(row.fields) }) : null;
}

// Loads a revision for a signed-in staff preview (?preview=<revision id>). Never used for signed-out visitors.
async function previewRevision(db, user, id) {
  if (!access.can(user,'content.view') || !id || !/^[a-f0-9-]{36}$/i.test(id)) return null;
  const row = await db('content_revisions as r').join('content_items as c', 'c.id', 'r.item_id').where('r.id', id)
    .select('r.id', 'r.number', 'r.fields', 'r.state', 'c.id as item_id', 'c.kind', 'c.key', 'c.label', 'c.initiative_id').first();
  return row?.kind==='page'&&PAGE_SECTIONS[row.key]?.adminOnly&&user.role!=='admin'?null:row;
}

// Where a piece of content appears on the public site (for preview and "view on site" links).
const publicPathFor = item => item.kind === 'page' ? PAGE_SECTIONS[item.key]?.path : item.kind === 'photo' ? PHOTO_SLOTS[item.key]?.path : item.kind === 'story' ? `/stories/${item.key}` : '/businesses';

// Everything a public page needs from published content in one read: page-section copy, the content object
// with published text and photo alt text applied, and the URL of each published page photo.
async function siteForRequest(db, preview) {
  const rows = await db('content_items as c').join('content_revisions as r', 'r.id', 'c.published_revision_id').whereIn('c.kind', ['page', 'photo']).select('c.kind', 'c.key', 'r.id as revision_id', 'r.fields');
  if (preview && ['page', 'photo'].includes(preview.kind)) {
    const index = rows.findIndex(row => row.kind === preview.kind && row.key === preview.key);
    const row = { kind: preview.kind, key: preview.key, revision_id: preview.id, fields: preview.fields };
    if (index >= 0) rows[index] = row; else rows.push(row);
  }
  const published = {}, photos = {};
  rows.forEach(row => { if (row.kind === 'page') published[row.key] = row.fields; else if (PHOTO_SLOTS[row.key]) photos[row.key] = { alt: row.fields.alt, url: `/site-photo/${row.revision_id}` }; });
  const copy = Object.fromEntries(Object.entries(PAGE_SECTIONS).map(([key, section]) => [key, Object.fromEntries(section.fields.map(f => [f.name, published[key]?.[f.name] ?? f.default]))]));
  return { copy, content: applyContent(published, photos), photos, words: wordingFor(published) };
}

// A page photo revision may be served if it is published, or to signed-in staff (for preview and review).
async function photoRevision(db, user, id) {
  if (!/^[a-f0-9-]{36}$/i.test(id || '')) return null;
  const row = await db('content_revisions as r').join('content_items as c', 'c.id', 'r.item_id').where({ 'r.id': id, 'c.kind': 'photo' }).select('r.id', 'r.fields', 'c.published_revision_id').first();
  if (!row || (!access.can(user,'content.view') && row.published_revision_id !== row.id)) return null;
  return row;
}

module.exports = {
  PAGE_SECTIONS, KIND_LABELS, STATE_LABELS, readFields, readStoryConsent, saveDraft, addStoryConsent, withdrawStoryConsent, changeState, unpublish, restore, listContent, getContent, defaultsFor,
  pageCopy, businessProfiles, publishedStories, publishedStory, previewRevision, publicPathFor, siteForRequest, photoRevision, PHOTO_SLOTS,
};
