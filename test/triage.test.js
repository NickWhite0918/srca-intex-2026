// AI inquiry triage (src/triage.js): accuracy on the labeled evaluation set, suggestions on new inquiries,
// staff overrides with logging, and that a triage problem can never lose an inquiry.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const request = require('supertest');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../db/seed');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');
const { createExternal } = require('../src/external');
const { classify } = require('../src/triage');
const { evaluate } = require('../scripts/triage-eval');

const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Set TEST_DATABASE_URL to a dedicated database whose name ends in _test. Integration tests clear only this database.');
const offline = () => createExternal({ fetch: async () => { throw new Error('offline in tests'); } });
const password = crypto.randomBytes(24).toString('hex');
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
let db, app, sessionStore, config, directory, admin, manager, viewer;

async function addStaff(role, name) {
  const person = { id: crypto.randomUUID(), email: `${role}-${crypto.randomBytes(3).toString('hex')}@example.test`, display_name: name, secret: newMfaSecret() };
  await db('staff_users').insert({ id: person.id, email: person.email, display_name: name, role, password_hash: await hashPassword(password), mfa_secret: encrypt(person.secret, config.encryptionKey) });
  return person;
}
async function login(person) {
  const agent = request.agent(app);
  const page = await agent.get('/login').expect(200);
  await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: person.email, password }).expect(302);
  const mfa = await agent.get('/login/mfa').expect(200);
  await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(person.email, person.secret).generate() }).expect(302);
  return agent;
}
async function sendInquiry(fields) {
  const sender = request.agent(app), form = await sender.get('/contact').expect(200);
  await sender.post('/inquiries').type('form').send({ _csrf: csrf(form.text), name: 'Test Sender', country: 'Solomon Islands', consent: 'yes', support_types: ['expertise'], source_page: '/contact', ...fields }).expect(303);
  return db('inquiries').where({ sender_email: fields.email }).orderBy('created_at', 'desc').first();
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-triage-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config);
  await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: offline() }));
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  admin = await addStaff('admin', 'Avery Admin');
  manager = await addStaff('crm-manager', 'Morgan Manager');
  viewer = await addStaff('viewer', 'Vic Viewer');
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('triage meets its accuracy bar on 30+ labeled inquiries it never trained on', () => {
  const result = evaluate();
  assert.ok(result.cases >= 30, 'the brief asks for at least 30 test inquiries');
  assert.ok(result.accuracy.type.percent >= 85, `type ${result.accuracy.type.percent}%`);
  assert.ok(result.accuracy.pillar.percent >= 80, `focus area ${result.accuracy.pillar.percent}%`);
  assert.ok(result.accuracy.value.percent >= 85, `likely value ${result.accuracy.value.percent}%`);
  assert.ok(result.accuracy.spam.percent >= 90, `spam ${result.accuracy.spam.percent}%`);
  assert.equal(result.spam.falseAlarms, 0, 'no genuine inquiry should be flagged as spam');
});

test('classification reads the message, not just the form choice', () => {
  const business = classify({ type: 'other', message: 'Our trucking company could ship donated building materials to the islands at no cost.', pillars: ['basic-needs'], organization: 'Island Freight', support: ['in-kind'] });
  assert.equal(business.type, 'business');
  assert.equal(business.spam, false);
  const spam = classify({ type: 'donor', message: 'Amazing deals at http://one.example and http://two.example, buy now!', pillars: ['education'] });
  assert.equal(spam.spam, true);
  assert.equal(spam.value, 'low');
  assert.match(spam.spamReasons.join(' '), /2 links/);
  const big = classify({ type: 'funder', message: 'Our foundation offers multi-year grants for school literacy programs.', pillars: ['education'], organization: 'Hope Foundation', giving: 'Over USD 10,000', support: ['funding'] });
  assert.deepEqual([big.type, big.pillar, big.value], ['funder', 'education', 'high']);
});

test('each new inquiry gets a stored suggestion with an owner, and no copy of the message', async () => {
  // Morgan already looks after a funder lead, so funder inquiries are suggested to them.
  await db('contacts').insert({ id: crypto.randomUUID(), email: 'existing@example.test', display_name: 'Existing Funder', country: 'USA', type: 'funder', owner_id: manager.id });
  const inquiry = await sendInquiry({ email: 'grants@example.test', type: 'funder', organization: 'Kauri Foundation', giving_range: 'Over USD 10,000', support_types: ['funding'], pillars: ['education'],
    message: 'The Kauri Foundation funds school literacy programs and would like to invite a grant proposal.' });
  const row = await db('inquiry_triage').where({ inquiry_id: inquiry.id }).first();
  assert.ok(row, 'triage row saved with the inquiry');
  assert.equal(row.predicted_type, 'funder');
  assert.equal(row.predicted_pillar, 'education');
  assert.equal(row.predicted_value, 'high');
  assert.equal(row.predicted_spam, false);
  assert.equal(row.suggested_owner_id, manager.id);
  assert.match(row.owner_reason, /Already looks after 1 lead of this type/);
  assert.ok(!Object.values(row).some(value => String(value).includes('literacy programs')), 'the message text is never copied into triage');
  // The lead page shows the suggestion to staff.
  const agent = await login(admin);
  const html = (await agent.get(`/admin/contacts/${inquiry.contact_id}`).expect(200)).text;
  assert.match(html, /AI triage suggestion/);
  assert.match(html, /Needs review/);
  assert.match(html, /Morgan Manager/);
  // Board cards carry the High value tag.
  assert.match((await agent.get('/admin/contacts?view=board').expect(200)).text, /High value/);
});

test('spam is flagged, gets no owner and is tagged on the board', async () => {
  const inquiry = await sendInquiry({ email: 'seo@example.test', type: 'other', pillars: ['education'], message: 'Rank first on Google with our SEO backlinks package. Visit http://a.example and http://b.example today.' });
  const row = await db('inquiry_triage').where({ inquiry_id: inquiry.id }).first();
  assert.equal(row.predicted_spam, true);
  assert.equal(row.suggested_owner_id, null);
  const agent = await login(admin);
  assert.match((await agent.get('/admin/contacts?view=board').expect(200)).text, /Possible spam/);
  assert.match((await agent.get(`/admin/contacts/${inquiry.contact_id}`).expect(200)).text, /Possible spam\./);
});

test('staff overrides update the lead, are logged per field and feed the accuracy page', async () => {
  const inquiry = await sendInquiry({ email: 'helper@example.test', type: 'donor', giving_range: 'Prefer to discuss', pillars: ['education'],
    message: 'I would like to give a gift for school supplies this year.' });
  const before = await db('inquiry_triage').where({ inquiry_id: inquiry.id }).first();
  assert.equal(before.predicted_type, 'donor');
  const agent = await login(admin);
  const page = await agent.get(`/admin/contacts/${inquiry.contact_id}`).expect(200);
  // Staff decide it is really a volunteer lead with a different owner; focus area, value and spam are kept.
  await agent.post(`/admin/contacts/${inquiry.contact_id}/triage/${inquiry.id}`).type('form')
    .send({ _csrf: csrf(page.text),version:before.version,contact_version:(await db('contacts').where({id:inquiry.contact_id}).first()).version, type: 'volunteer', pillar: before.predicted_pillar, value: before.predicted_value, owner_id: manager.id })
    .expect(303).expect('location', `/admin/contacts/${inquiry.contact_id}?triage=saved#triage`);
  const contact = await db('contacts').where({ id: inquiry.contact_id }).first();
  assert.equal(contact.type, 'volunteer');
  assert.equal(contact.owner_id, manager.id);
  const overrides = await db('triage_overrides').where({ inquiry_id: inquiry.id }).orderBy('field');
  assert.deepEqual(overrides.map(o => [o.field, o.predicted, o.chosen]), [['owner', before.suggested_owner_id, manager.id], ['type', 'donor', 'volunteer']]);
  assert.ok(await db('audit_events').where({ action: 'triage.reviewed', entity_id: inquiry.id }).first());
  const after = await db('inquiry_triage').where({ inquiry_id: inquiry.id }).first();
  assert.equal(after.final_type, 'volunteer');
  assert.equal(after.reviewed_by, admin.id);
  // A later decision keeps the original review and its overrides as history.
  const again = await agent.get(`/admin/contacts/${inquiry.contact_id}?triage=saved`).expect(200);
  assert.match(again.text, /Triage decision saved\./);
  await agent.post(`/admin/contacts/${inquiry.contact_id}/triage/${inquiry.id}`).type('form')
    .send({ _csrf: csrf(again.text),version:after.version,contact_version:contact.version, type: 'donor', pillar: before.predicted_pillar, value: before.predicted_value, owner_id: manager.id }).expect(303);
  assert.deepEqual((await db('triage_overrides').where({ inquiry_id: inquiry.id }).orderBy('review_version').orderBy('field')).map(o => o.field), ['owner','type','owner']);
  // Accuracy page: one reviewed inquiry, type kept, owner changed.
  const accuracy = (await agent.get('/admin/triage').expect(200)).text;
  assert.match(accuracy, /1 inquiry triaged · 1 reviewed by staff/);
  assert.match(accuracy, /100%[\s\S]{0,120}Type/);
  assert.match(accuracy, /0%[\s\S]{0,120}Owner/);
  assert.match(accuracy, /Pre-launch test/);
  assert.match(accuracy, /Morgan Manager/);
});

test('people without edit access cannot change triage, and bad choices are rejected', async () => {
  const inquiry = await sendInquiry({ email: 'plain@example.test', type: 'volunteer', pillars: ['basic-needs'], message: 'I am a nurse and would like to volunteer at a health clinic.' });
  const viewerAgent = await login(viewer);
  const home = await viewerAgent.get('/admin').expect(200);
  const denied = await viewerAgent.post(`/admin/contacts/${inquiry.contact_id}/triage/${inquiry.id}`).type('form').send({ _csrf: csrf(home.text), type: 'donor', pillar: 'none', value: 'low' });
  assert.equal(denied.status, 403);
  const agent = await login(admin);
  const page = await agent.get(`/admin/contacts/${inquiry.contact_id}`).expect(200);
  const bad = await agent.post(`/admin/contacts/${inquiry.contact_id}/triage/${inquiry.id}`).type('form').send({ _csrf: csrf(page.text), type: 'alien', pillar: 'none', value: 'low' });
  assert.equal(bad.status, 400);
  assert.equal(await db('triage_overrides').count('* as n').first().then(r => Number(r.n)), 0);
});

test('a triage problem never loses the inquiry', async () => {
  await db.raw('ALTER TABLE inquiry_triage RENAME TO inquiry_triage_offline');
  try {
    const inquiry = await sendInquiry({ email: 'still-saved@example.test', type: 'donor', giving_range: 'Under USD 1,000', pillars: ['education'], message: 'A small gift for school supplies.' });
    assert.ok(inquiry, 'the inquiry is saved even though triage could not be stored');
    assert.ok(await db('contacts').where({ email: 'still-saved@example.test' }).first());
  } finally {
    await db.raw('ALTER TABLE inquiry_triage_offline RENAME TO inquiry_triage');
  }
  // The lead page still works without a suggestion.
  const contact = await db('contacts').where({ email: 'still-saved@example.test' }).first();
  const agent = await login(admin);
  const html = (await agent.get(`/admin/contacts/${contact.id}`).expect(200)).text;
  assert.doesNotMatch(html, /AI triage suggestion/);
});


test('triage report keeps assigned/shared lead scope for totals and override links', async () => {
  const worker = await addStaff('relationship-staff', 'Riley Relationship');
  const own = await sendInquiry({ email:'own@example.test', type:'other', pillars:['education'], message:'I can help students with school supplies.' });
  const hidden = await sendInquiry({ email:'hidden@example.test', type:'other', pillars:['education'], message:'I can help students with school supplies too.' });
  await db('contacts').where({id:own.contact_id}).update({owner_id:worker.id});
  await db('contacts').where({id:hidden.contact_id}).update({owner_id:manager.id});
  for (const inquiry of [own,hidden]) await db('triage_overrides').insert({id:crypto.randomUUID(),inquiry_id:inquiry.id,field:'type',predicted:'other',chosen:'volunteer',staff_id:admin.id});
  const actor=await require('../src/access').load(db,await db('staff_users').where({id:worker.id}).first());
  const report=await require('../src/triage').accuracy(db,actor);
  assert.equal(report.totals.triaged,1);
  assert.deepEqual(report.overrides.map(o=>o.contact_id),[own.contact_id]);
  const agent=await login(worker);
  const html=(await agent.get('/admin/triage').expect(200)).text;
  assert.match(html,/1 inquiry triaged/);
  assert.ok(!html.includes(hidden.contact_id));
  await db('contact_access').insert({contact_id:hidden.contact_id,staff_id:worker.id,access:'view',granted_by:admin.id});
  assert.equal((await require('../src/triage').accuracy(db,actor)).totals.triaged,2);
  assert.equal((await require('../src/triage').accuracy(db,{role:'viewer'})).totals.triaged,0);
});
