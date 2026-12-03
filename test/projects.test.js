// Site content → Projects and businesses (src/projects.js): add, edit, hide and delete, with the safety rules.
const { test, before, after, beforeEach, afterEach } = require('node:test');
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
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-projects-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config);
  await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: offline() }));
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  admin = await addStaff('admin', 'Avery Admin');
  manager = await addStaff('content-editor', 'Cora Content');
  viewer = await addStaff('field-worker', 'Finn Field');
});
// Remove the records these tests add, so other test files that pick "the first project" never see them.
afterEach(async () => { const ids = await db('initiatives').where('locality', 'Auki test site, Malaita').pluck('id'); if (ids.length) { await db('field_entries').whereIn('initiative_id', ids).delete(); await db('initiatives').whereIn('id', ids).delete(); } });
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

const form = (extra = {}) => ({ name: 'Auki Water Tanks', kind: 'project', pillar_id: 'basic-needs', summary: 'Rainwater tanks for families in Auki.', locality: 'Auki test site, Malaita', public_latitude: '-8.77', public_longitude: '160.70', active: 'yes', ...extra });

test('staff add a project, edit it, and hide it from the public site and the field app', async () => {
  const agent = await login(admin);
  const page = await agent.get('/admin/projects/new').expect(200);
  await agent.post('/admin/projects').type('form').send({ _csrf: csrf(page.text), ...form() }).expect(303).expect('location', '/admin/projects?done=added');
  const row = await db('initiatives').where({ name: 'Auki Water Tanks' }).first();
  assert.deepEqual([row.kind, row.pillar_id, row.is_demo, row.active, Number(row.public_latitude)], ['project', 'basic-needs', false, true, -8.77]);
  assert.match((await request(app).get(`/initiatives/${row.slug}`).expect(200)).text, /Rainwater tanks for families in Auki/);
  // Rename and hide: the web address stays the same, and the public page disappears.
  const edit = await agent.get(`/admin/projects/${row.id}/edit`).expect(200);
  assert.match(edit.text, new RegExp(`/initiatives/${row.slug}`));
  await agent.post(`/admin/projects/${row.id}`).type('form').send({ _csrf: csrf(edit.text), ...form({ name: 'Auki Rainwater Project', active: '' }) }).expect(303);
  const after = await db('initiatives').where({ id: row.id }).first();
  assert.deepEqual([after.name, after.slug, after.active], ['Auki Rainwater Project', row.slug, false]);
  await request(app).get(`/initiatives/${row.slug}`).expect(404);
  const list = (await agent.get('/admin/projects?done=saved').expect(200)).text;
  assert.match(list, /Changes saved\./); assert.match(list, /Auki Rainwater Project[\s\S]*?Hidden/);
  assert.ok(await db('audit_events').where({ action: 'initiative.updated', entity_id: row.id }).first());
});

test('bad input is explained and nothing is saved', async () => {
  const agent = await login(admin);
  const before = await db('initiatives').count('* as n').first().then(r => Number(r.n));
  const page = await agent.get('/admin/projects/new').expect(200);
  const example = await agent.post('/admin/projects').type('form').send({ _csrf: csrf(page.text), ...form({ name: 'Example clinic' }) }).expect(400);
  assert.match(example.text, /Tick &#34;This is an example&#34;|Tick "This is an example"/);
  assert.match(example.text, /value="Example clinic"/, 'typed values are kept');
  const half = await agent.post('/admin/projects').type('form').send({ _csrf: csrf(page.text), ...form({ public_longitude: '' }) }).expect(400);
  assert.match(half.text, /both a latitude and a longitude/);
  const far = await agent.post('/admin/projects').type('form').send({ _csrf: csrf(page.text), ...form({ public_latitude: '40.2' }) }).expect(400);
  assert.match(far.text, /latitude between -13 and -5/);
  assert.equal(await db('initiatives').count('* as n').first().then(r => Number(r.n)), before, 'nothing was saved');
});

test('only Admin deletes, and only records with no history', async () => {
  const agent = await login(admin);
  const page = await agent.get('/admin/projects/new').expect(200);
  await agent.post('/admin/projects').type('form').send({ _csrf: csrf(page.text), ...form() }).expect(303);
  const row = await db('initiatives').where({ name: 'Auki Water Tanks' }).first();
  // A content editor can edit but not delete.
  const editor = await login(manager);
  const editorList = await editor.get('/admin/projects').expect(200);
  assert.doesNotMatch(editorList.text, /Delete permanently/);
  assert.equal((await editor.post(`/admin/projects/${row.id}/delete`).type('form').send({ _csrf: csrf(editorList.text) })).status, 403);
  // With a field report attached, delete is refused with a way forward.
  const reportId = crypto.randomUUID();
  await db('field_entries').insert({ id: reportId, initiative_id: row.id, recorded_by: admin.id, occurred_on: '2026-11-20', entry_type: 'visit', location_unavailable_reason: 'Office', status: 'pending', submission_hash: crypto.randomBytes(16).toString('hex') });
  const list = await agent.get('/admin/projects').expect(200);
  const refused = await agent.post(`/admin/projects/${row.id}/delete`).type('form').send({ _csrf: csrf(list.text) }).expect(409);
  assert.match(refused.text, /Untick &#34;Show on the site&#34;|Untick "Show on the site"/);
  assert.ok(await db('initiatives').where({ id: row.id }).first());
  // Without history it goes, and the deletion is audited.
  await db('field_entries').where({ id: reportId }).delete();
  await agent.post(`/admin/projects/${row.id}/delete`).type('form').send({ _csrf: csrf(list.text) }).expect(303).expect('location', '/admin/projects?done=deleted');
  assert.equal(await db('initiatives').where({ id: row.id }).first(), undefined);
  assert.ok(await db('audit_events').where({ action: 'initiative.deleted', entity_id: row.id }).first());
});

test('people without content access cannot reach the projects pages', async () => {
  const agent = await login(viewer);
  assert.equal((await agent.get('/admin/projects')).status, 403);
  assert.equal((await agent.get('/admin/projects/new')).status, 403);
  // Site content links to the new page.
  assert.match((await (await login(admin)).get('/admin/content').expect(200)).text, /href="\/admin\/projects"/);
});

test('published business descriptions have one owner across cards, details and structural editing',async()=>{
 const service=require('../src/projects'),id=await service.create(db,admin,form({name:'Synthetic business',kind:'business',pillar_id:'job-creation',summary:'Unpublished fallback'})),itemId=crypto.randomUUID(),revisionId=crypto.randomUUID();
 try{
   const project=await service.get(db,id);
   await db('content_items').insert({id:itemId,kind:'business',key:project.slug,label:'Synthetic business',initiative_id:id,created_by:admin.id});
   await db('content_revisions').insert({id:revisionId,item_id:itemId,number:1,fields:JSON.stringify({summary:'Published description',description:'Published detail'}),state:'published',created_by:admin.id});
   await db('content_items').where({id:itemId}).update({published_revision_id:revisionId});
   await service.update(db,manager,id,form({name:'Renamed business',kind:'business',pillar_id:'job-creation',summary:'Must not override publication'}));
   assert.equal((await service.get(db,id)).summary,'Unpublished fallback');
   for(const url of ['/businesses','/initiatives/'+project.slug,'/our-work/job-creation'])assert.match((await request(app).get(url).expect(200)).text,/Published description/);
   const agent=await login(manager);assert.match((await agent.get('/admin/projects/'+id+'/edit').expect(200)).text,/Edit and publish its description/);
   await assert.rejects(service.update(db,admin,id,form({kind:'project'})),{status:400});
 }finally{await db('content_items').where({id:itemId}).delete();await db('initiatives').where({id}).delete();}
});
