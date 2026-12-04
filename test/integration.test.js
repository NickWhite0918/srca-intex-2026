const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const request = require('supertest');
const sharp = require('sharp');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, examples } = require('../db/seed');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');
const { submitInquiry, submitEntry, publicMetrics } = require('../src/services');
const { csvCell } = require('../src/routes/admin');
const crm = require('../src/crm');
const { createExternal } = require('../src/external');
const { createStripe } = require('../src/donations');
const { PRIVACY_NOTICE_VERSION, PUBLICATION_CONSENT_VERSION } = require('../src/privacy');
// Tests never call the real internet: by default every external API call fails, so pages show their fallbacks.
const offline = () => createExternal({ fetch: async () => { throw new Error('offline in tests'); } });

const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Set TEST_DATABASE_URL to a dedicated database whose name ends in _test. Integration tests clear only this database.');
let db, app, sessionStore, config, directory, users;
const password = crypto.randomBytes(24).toString('hex');
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
const contactInput = (extra = {}) => ({ display_name: 'CRM Test Person', email: `${crypto.randomUUID()}@example.test`,
  country: 'Solomon Islands', type: 'business', organization: 'Synthetic organization', organization_role: 'Coordinator',
  phone: '+677 555 0100', status: 'New', owner_id: '', ...extra });
const inquiryInput = (extra = {}) => ({ email: 'repeat-crm@example.test', name: 'Original Sender', type: 'business',
  country: 'Solomon Islands', message: 'A synthetic inquiry.', consent: 'yes', pillars: ['education'],
  support_types: ['expertise'], source_page: '/contact', ...extra });
const entry = (extra = {}) => ({ id: crypto.randomUUID(), initiativeId: examples[0].id, type: 'people_served', date: '2026-11-29', peopleServed: 7, latitude: -9.43, longitude: 159.95, note: 'Private testing note', photos: [], consents: [], ...extra });
async function login(role = 'admin', runtime = app) {
  const user = users[role], agent = request.agent(runtime);
  const page = await agent.get('/login').expect(200);
  await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: user.email, password }).expect(302);
  const mfa = await agent.get('/login/mfa').expect(200);
  const mfaToken = totp(user.email, user.secret).generate();
  await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: mfaToken }).expect(302);
  const home = await agent.get('/admin').expect(200);
  return { agent, token: csrf(home.text), user, mfaToken };
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-tests-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config);
  await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: offline() }));
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  await db('customer_message_settings').insert({id:1}).onConflict('id').ignore();
  await db('customer_message_settings').where({id:1}).update({email_enabled:false,sms_enabled:false,on_inquiry:true,on_donation:true,resend_key_encrypted:null,twilio_auth_encrypted:null,email_sender_verified:false,sms_optout_ready:false,version:1});
  // Synthetic workflow fixtures are real-report stand-ins, separate from the demo-only seed contract.
  await db('initiatives').whereIn('id',examples.map(i=>i.id)).update({is_demo:false});
  await db('message_suppressions').delete();
  await db('customer_message_callbacks').delete();
  users = {};
  const encodedPassword = await hashPassword(password);
  for (const role of ['admin', 'editor', 'viewer']) {
    const secret = newMfaSecret();
    users[role] = { id: crypto.randomUUID(), email: `${role}@example.test`, display_name: role, role, permission_override:role==='viewer'?JSON.stringify({'crm.view':true,'crm.all':true,'field.view':true,'field.all':true,'pitches.view':true,'donations.view':true,'content.view':true,'roadmap.view':true}):null, password_hash: encodedPassword, mfa_secret: encrypt(secret, config.encryptionKey), secret };
    const { secret: omitted, ...row } = users[role];
    await db('staff_users').insert(row);
  }
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('inline wording saves versioned public drafts, preserves sibling fields, and publishes escaped text',async()=>{
 await db.raw('TRUNCATE content_items, content_revisions CASCADE');
 const {agent,token}=await login('admin');
 await agent.post('/admin/edit-mode').type('form').send({_csrf:token,return_to:'/admin/contacts'}).expect(303).expect('location','/admin/contacts');
 const query={target:'page:home-hero',field:'heading'};
 const initial=(await agent.get('/api/content/inline').query(query).expect(200)).body;
 await agent.post('/api/content/inline').send({...query,version:initial.version,value:'No CSRF'}).expect(403);
 await agent.post('/api/content/inline').set('X-CSRF-Token',token).send({...query,version:initial.version,value:''}).expect(400);
 const saved=(await agent.post('/api/content/inline').set('X-CSRF-Token',token).send({...query,version:initial.version,value:'A draft <script>alert(1)</script>'}).expect(200)).body;
 const originalLead=require('../src/publishing').PAGE_SECTIONS['home-hero'].fields.find(f=>f.name==='lead').default;
 assert.equal((await db('content_revisions').where({id:saved.previewId}).first()).fields.lead,originalLead);
 assert.doesNotMatch((await request(app).get('/').expect(200)).text,/A draft/);
 const preview=(await agent.get('/?preview='+saved.previewId).expect(200)).text;assert.match(preview,/A draft &lt;script&gt;/);assert.doesNotMatch(preview,/<script>alert/);
 await agent.post('/api/content/inline').set('X-CSRF-Token',token).send({...query,version:initial.version,value:'Stale'}).expect(409);
 const live=(await agent.post('/api/content/inline').set('X-CSRF-Token',token).send({...query,version:saved.version,value:'Published heading',publish:true}).expect(200)).body;
 assert.equal(live.status,'published');assert.match((await request(app).get('/').expect(200)).text,/Published heading/);
 assert.doesNotMatch((await request(app).get('/').expect(200)).text,/data-inline-target/);
 const [one,two]=await Promise.all(['One','Two'].map(value=>agent.post('/api/content/inline').set('X-CSRF-Token',token).send({...query,version:live.version,value})));assert.deepEqual([one.status,two.status].sort(),[200,409]);
 await db.raw('TRUNCATE content_items, content_revisions CASCADE');
});
test('inline wording keeps admin interfaces Admin-only and business records outside copy editing',async()=>{
 await db.raw('TRUNCATE content_items, content_revisions CASCADE');
 const admin=await login('admin'),editor=await login('editor'),viewer=await login('viewer');
 const publishing=require('../src/publishing'),section=publishing.PAGE_SECTIONS['copy-ui-admin-contacts'],field=section.fields.find(f=>f.default==='Donors & Partners');assert.ok(field);
 const query={target:'page:'+section.key,field:field.name};
 await editor.agent.get('/api/content/inline').query(query).expect(403);await viewer.agent.get('/api/content/inline').query({target:'page:home-hero',field:'heading'}).expect(403);
 await editor.agent.post('/api/content/inline').set('X-CSRF-Token',editor.token).send({...query,version:1,value:'Forbidden'}).expect(403);
 await editor.agent.post('/admin/content/page/'+section.key).type('form').send({_csrf:editor.token,version:1,[field.name]:'Forbidden'}).expect(403);
 const initial=(await admin.agent.get('/api/content/inline').query(query).expect(200)).body;
 const saved=(await admin.agent.post('/api/content/inline').set('X-CSRF-Token',admin.token).send({...query,version:initial.version,value:'Relationships desk'}).expect(200)).body;
 assert.doesNotMatch((await admin.agent.get('/admin/contacts?view=board').expect(200)).text,/Relationships desk/);
 assert.match((await admin.agent.get('/admin/contacts?preview='+saved.previewId).expect(200)).text,/Relationships desk/);
 assert.doesNotMatch((await viewer.agent.get('/admin/contacts?preview='+saved.previewId).expect(200)).text,/Relationships desk/);
 await editor.agent.get('/admin/content/'+saved.itemId).expect(403);
 await admin.agent.post('/api/content/inline').set('X-CSRF-Token',admin.token).send({...query,version:saved.version,value:'Relationships desk',publish:true}).expect(200);
 assert.match((await viewer.agent.get('/admin/contacts?view=board').expect(200)).text,/Relationships desk/);
 for(const target of ['contacts:any','donation:any','staff:any'])await admin.agent.get('/api/content/inline').query({target,field:'name'}).expect(404);
 await editor.agent.post('/api/content/inline').set('X-CSRF-Token',editor.token).send({target:'page:home-hero',field:'heading',version:1,value:'Editor direct publish',publish:true}).expect(403);
 await admin.agent.post('/admin/edit-mode').type('form').send({_csrf:admin.token,return_to:'/admin/team'}).expect(303);
 const page=(await admin.agent.get('/admin/team').expect(200)).text;assert.match(page,/data-inline-target="page:copy-ui-admin-team"/);assert.doesNotMatch(page,/data-inline[^>]*admin@example.test/);
 await db.raw('TRUNCATE content_items, content_revisions CASCADE');
});
test('public page shells render, escape content, and stay under the first-load budget', async () => {
  const pages = ['/', '/about', '/our-work', '/our-work/education', '/impact-map', '/businesses', '/businesses/pitch', '/businesses/pitch/thank-you', `/initiatives/${examples[0].slug}`, '/accountability', '/get-involved', '/university-projects', '/contact', '/privacy', '/terms', '/cookies', '/login'];
  // Budget: bytes as sent. Public pages carry the stylesheet inline and are sent compressed (src/compression.js).
  for (const page of pages) { const result = await request(app).get(page).expect(200); assert.match(result.text, /<html lang="en">/); const sent = require('node:zlib').brotliCompressSync(result.text).length; assert.ok(sent < 60000, `${page} sends ${sent} bytes`); }
  const publicNotice=(await request(app).get('/privacy').expect(200)).text;assert.match(publicNotice,/Current website notice/);assert.doesNotMatch(publicNotice,new RegExp(PRIVACY_NOTICE_VERSION));
  await request(app).get('/favicon.ico').expect(200).expect('Content-Type', /image\/png/);
  // Public pages inline the stylesheet (no extra round trip on slow networks); scripts are linked with a content
  // version, and staff pages link the versioned stylesheet, so browsers fetch new files right after a deploy.
  const linked = (await request(app).get('/').expect(200)).text;
  assert.match(linked, /<style>[^<]*\.site-header\s*\{/); assert.doesNotMatch(linked, /href="\/assets\/site\.css/);
  assert.match(linked, /src="\/assets\/home\.js\?v=[a-f0-9]{10}"/);
  const { agent: staffAgent } = await login('admin');
  const cssLink = (await staffAgent.get('/admin').expect(200)).text.match(/href="\/assets\/site\.css\?v=([a-f0-9]{10})"/);
  assert.ok(cssLink, 'staff pages link a versioned site.css');
  await request(app).get(`/assets/site.css?v=${cssLink[1]}`).expect(200).expect('Content-Type', /css/);
  // Tab icons carry a content version so browsers drop a cached old logo. The static field page and its manifest
  // hard-code the version: if a logo file changes, this fails until their ?v= values are updated.
  const iconVersion = file => require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(path.join(__dirname, '../public', file))).digest('hex').slice(0, 10);
  assert.match((await request(app).get('/').expect(200)).text, new RegExp(`rel="icon" href="/assets/srca-icon\\.png\\?v=${iconVersion('srca-icon.png')}"`));
  assert.match((await request(app).get('/field/offline.html').expect(200)).text, new RegExp(`/assets/srca-icon\\.png\\?v=${iconVersion('srca-icon.png')}"`));
  const manifest = await fs.readFile(path.join(__dirname, '../public/field/manifest.webmanifest'), 'utf8');
  for (const file of ['icon-192.png', 'icon-512.png']) assert.ok(manifest.includes(`/assets/${file}?v=${iconVersion(file)}`), file);
  await request(app).get('/assets/srca-icon.png').expect(200);
  const home = await request(app).get('/').expect(200);
  assert.match(home.text, /id="where-we-work"/);
  assert.doesNotMatch(home.text, /class="map-marker pillar-dot-(?![^"]*is-example)[^"]*"/, 'projects without approved field entries stay off the public map (labeled examples aside)');
  const impactEmpty = await request(app).get('/impact-map').expect(200);
  // Real projects without approved entries stay off the map; only labeled examples (is-example) may show, with no results.
  assert.doesNotMatch(impactEmpty.text, /class="map-marker pillar-dot-(?![^"]*is-example)[^"]*"/, 'projects without approved field entries stay off the impact map');
  const accountability = await request(app).get('/accountability').expect(200);
  assert.match(accountability.text, /CT 134 of 2026/);
  assert.match(accountability.text, /<a href="\/impact-map" data-label="Impact" aria-current="page">/);
  assert.equal((accountability.text.match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1].match(/ aria-current="page">/g) || []).length, 1, 'only the current page is marked in the menu');
  assert.match((await request(app).get('/businesses/pitch').expect(200)).text, /<a href="\/our-work" data-label="Our work" aria-current="page">/);
  assert.equal((accountability.text.match(/<dd><span class="visually-hidden">0<\/span>/g) || []).length, 3, 'live counters show only approved entries');
  const field = await request(app).get('/field/offline.html').expect(200);
  let bytes = Buffer.byteLength(field.text);
  for (const asset of ['/assets/site.css','/assets/icon.svg','/assets/field/queue.js','/assets/field/app.js']) { const result = await request(app).get(asset).expect(200); bytes += Buffer.byteLength(result.text || result.body); }
  assert.ok(bytes < 1000000, `Field shell total ${bytes} bytes`);
});
test('policies and notices are published and listed under Accountability documents', async () => {
  const privacy = (await request(app).get('/privacy').expect(200)).text;
  assert.match(privacy, /<h2>[^<]*Donations[^<]*<\/h2>/); assert.match(privacy, /never reach SRCA’s servers/); assert.match(privacy, /href="\/cookies"/);
  const terms = (await request(app).get('/terms').expect(200)).text;
  assert.match(terms, /DRAFT FOR SRCA APPROVAL/); assert.match(terms, /has not yet set a refund policy/);
  const cookies = (await request(app).get('/cookies').expect(200)).text;
  assert.match(cookies, /<code>srca\.sid<\/code>/);
  // The notice must match the real cookie: the session cookie name in src/app.js.
  const visit = await request(app).get('/contact').expect(200);
  assert.ok((visit.headers['set-cookie'] || []).every(c => c.startsWith('srca.sid=')), 'only the documented cookie is set');
  const docs = (await request(app).get('/accountability').expect(200)).text;
  for (const href of ['/privacy', '/terms', '/cookies']) assert.match(docs, new RegExp(`class="tag link" href="${href}"`));
  assert.match(docs, /Draft for SRCA approval/);
  assert.match(terms, /<footer[\s\S]*href="\/terms"[\s\S]*href="\/cookies"/);
});

test('inquiries persist, repeat email matches preserve pipeline, and no-consent forms fail', async () => {
  const agent = request.agent(app), page = await agent.get('/contact');
  const body = { _csrf: csrf(page.text), email: 'PARTNER@example.test', name: '<script>alert(1)</script>', type: 'business', country: 'Solomon Islands', message: 'We would like to help.', consent: 'yes', pillars: ['education'], support_types: ['expertise'], source_page: '/contact' };
  await agent.post('/inquiries').type('form').send({ ...body, consent: '' }).expect(400);
  await agent.post('/inquiries').type('form').send({ ...body, newsletter_opt_in: 'yes' }).expect(303);
  const firstInquiry = await db('inquiries').first();
  assert.equal(firstInquiry.privacy_notice_version, PRIVACY_NOTICE_VERSION);
  assert.ok(firstInquiry.newsletter_opted_in_at);
  const contact = await db('contacts').first();
  await db('contacts').where({ id: contact.id }).update({ status: 'In conversation', owner_id: users.editor.id });
  await agent.post('/inquiries').type('form').send({ ...body, email: 'partner@example.test' }).expect(303);
  assert.equal((await db('contacts').count('* as count').first()).count, '1');
  assert.equal((await db('inquiries').count('* as count').first()).count, '2');
  assert.equal((await db('contacts').first()).status, 'In conversation');
  const { agent: staff } = await login();
  const result = await staff.get(`/admin/contacts/${contact.id}`).expect(200);
  assert.match(result.text, /&lt;script&gt;/); assert.doesNotMatch(result.text, /<script>alert/);
});

test('get involved paths prefill the inquiry type, invalid forms keep their values, and valid ones reach the CRM', async () => {
  const paths = await request(app).get('/get-involved').expect(200);
  for (const type of ['donor', 'university', 'business']) assert.match(paths.text, new RegExp(`href="/contact\\?type=${type}&amp;support=`));
  const agent = request.agent(app);
  const page = await agent.get('/contact?type=university&support=student-projects&pillar=education').expect(200);
  assert.match(page.text, /<option value="university" selected>/);
  assert.match(page.text, /value="student-projects" checked/);
  assert.match(page.text, /value="education" checked/);
  assert.match(page.text, /Our university partnerships team/, 'shows the contact for this path');
  const body = { _csrf: csrf(page.text), type: 'university', name: '<b>Student Lead</b>', email: 'not-an-email', country: '', message: 'We have a capstone team.', pillars: ['education'], support_types: ['student-projects'], source_page: '/contact' };
  const rejected = await agent.post('/inquiries').type('form').send(body).expect(400);
  assert.match(rejected.text, /id="error-summary"/);
  assert.match(rejected.text, /Enter a valid email address/);
  assert.match(rejected.text, /Enter your university and program/);
  assert.match(rejected.text, /Please agree so we can store your details/);
  assert.match(rejected.text, /value="&lt;b&gt;Student Lead&lt;\/b&gt;"/, 'typed values come back escaped');
  assert.equal((await db('contacts').count('* as count').first()).count, '0', 'nothing is saved until the form is valid');
  const accepted = await agent.post('/inquiries').type('form').send({ ...body, name: 'Student Lead', email: 'Lead@Example.test', country: 'Utah', university_program: 'BYU, Information Systems', consent: 'yes' }).expect(303);
  assert.equal(accepted.headers.location, '/contact/thank-you?type=university');
  const contact = await db('contacts').first();
  assert.equal(contact.email, 'lead@example.test');
  assert.equal(contact.type, 'university');
  assert.equal(contact.status, 'New');
  const inquiry = await db('inquiries').where({ contact_id: contact.id }).first();
  assert.equal(inquiry.university_program, 'BYU, Information Systems');
  assert.deepEqual((await db('inquiry_support_types').where({ inquiry_id: inquiry.id })).map(row => row.support_type), ['student-projects']);
  const receipt = await agent.get(accepted.headers.location).expect(200);
  assert.match(receipt.text, /Our university partnerships team/);
});

test('staff content drafts stay private, need review to publish, keep every version and can be restored', async () => {
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
  const { agent: editor, token: editorToken } = await login('editor');
  const { agent: admin, token: adminToken } = await login('admin');
  const { agent: viewer, token: viewerToken } = await login('viewer');
  assert.match((await request(app).get('/').expect(200)).text, /Opportunity starts with people\./);
  await editor.get('/admin/content').expect(200);
  await editor.get('/admin/content/page/home-hero/edit').expect(200);

  // Invalid drafts are refused with field errors and nothing is saved.
  const invalid = await editor.post('/admin/content/page/home-hero').type('form').send({ _csrf: editorToken, version: '1', heading: '', lead: 'x' }).expect(400);
  assert.match(invalid.text, /Enter the heading \(up to 120 characters\)/);
  assert.equal((await db('content_revisions').count('* as count').first()).count, '0');

  // A saved draft is private: the public page, and a signed-out preview link, still show the live text.
  const saved = await editor.post('/admin/content/page/home-hero').type('form').send({ _csrf: editorToken, version: '1', heading: '<b>Kaleido</b> together.', lead: 'A new introduction.' }).expect(303);
  const itemId = saved.headers.location.match(/content\/([a-f0-9-]{36})/)[1];
  const draft = await db('content_revisions').where({ item_id: itemId, number: 1 }).first();
  assert.equal(draft.state, 'draft');
  assert.doesNotMatch((await request(app).get('/').expect(200)).text, /Kaleido/);
  assert.doesNotMatch((await request(app).get(`/?preview=${draft.id}`).expect(200)).text, /Kaleido/);
  const preview = await editor.get(`/?preview=${draft.id}`).expect(200);
  assert.match(preview.text, /&lt;b&gt;Kaleido&lt;\/b&gt; together\./); assert.match(preview.text, /isn’t public yet/);

  // Viewers can read but not change content; stale versions are refused.
  await viewer.get(`/admin/content/${itemId}`).expect(200);
  await viewer.post(`/admin/content/${itemId}`).type('form').send({ _csrf: viewerToken, version: '2', heading: 'x', lead: 'y' }).expect(403);
  await editor.post(`/admin/content/${itemId}/submit`).type('form').send({ _csrf: editorToken, version: '1', number: '1' }).expect(409);
  await editor.post(`/admin/content/${itemId}/publish`).type('form').send({ _csrf: editorToken, version: '2', number: '1' }).expect(409);

  // Review: the author can't publish their own draft; an admin can, after it is sent for review.
  await editor.post(`/admin/content/${itemId}/submit`).type('form').send({ _csrf: editorToken, version: '2', number: '1' }).expect(303);
  await editor.post(`/admin/content/${itemId}/publish`).type('form').send({ _csrf: editorToken, version: '3', number: '1' }).expect(403);
  await admin.post(`/admin/content/${itemId}/publish`).type('form').send({ _csrf: adminToken, version: '3', number: '1' }).expect(303);
  const live = (await request(app).get('/').expect(200)).text;
  assert.match(live, /&lt;b&gt;Kaleido&lt;\/b&gt; together\./); assert.doesNotMatch(live, /<b>Kaleido/);

  // A second version, then restoring version 1 as a new draft keeps all three versions.
  await editor.post(`/admin/content/${itemId}`).type('form').send({ _csrf: editorToken, version: '4', heading: 'Second heading.', lead: 'Second introduction.' }).expect(303);
  await editor.get(`/admin/content/${itemId}/versions/2`).expect(200);
  await editor.post(`/admin/content/${itemId}/restore`).type('form').send({ _csrf: editorToken, version: '5', number: '1' }).expect(303);
  const versions = await db('content_revisions').where({ item_id: itemId }).orderBy('number');
  assert.deepEqual(versions.map(r => [r.number, r.state]), [[1, 'published'], [2, 'draft'], [3, 'draft']]);
  assert.equal(versions[2].restored_from, 1); assert.equal(versions[2].fields.heading, '<b>Kaleido</b> together.');
  // Going back to the default text keeps the history.
  await admin.post(`/admin/content/${itemId}/unpublish`).type('form').send({ _csrf: adminToken, version: '6' }).expect(303);
  assert.match((await request(app).get('/').expect(200)).text, /Opportunity starts with people\./);
  const actions = (await db('audit_events').where({ entity_id: itemId }).select('action')).map(e => e.action);
  for (const action of ['content.draft_saved', 'content.submitted', 'content.published', 'content.restored', 'content.unpublished']) assert.ok(actions.includes(action), action);

  // Business profiles: a published summary replaces the stored one on the Businesses page.
  const business = await db('initiatives').where({ kind: 'business' }).first();
  const profile = await editor.post(`/admin/content/business/${business.slug}`).type('form').send({ _csrf: editorToken, version: '1', summary: 'A published business summary.', description: 'Longer description.' }).expect(303);
  const profileId = profile.headers.location.match(/content\/([a-f0-9-]{36})/)[1];
  assert.doesNotMatch((await request(app).get('/businesses').expect(200)).text, /A published business summary/);
  await editor.post(`/admin/content/${profileId}/submit`).type('form').send({ _csrf: editorToken, version: '2', number: '1' }).expect(303);
  await admin.post(`/admin/content/${profileId}/publish`).type('form').send({ _csrf: adminToken, version: '3', number: '1' }).expect(303);
  assert.match((await request(app).get('/businesses').expect(200)).text, /A published business summary/);
  assert.match((await request(app).get(`/initiatives/${business.slug}`).expect(200)).text, /Longer description\./);

  // Stories need a structured active consent; guardian consent is mandatory for a child and withdrawal removes public display.
  const story = await editor.post('/admin/content/stories').type('form').send({ _csrf: editorToken, title: 'A new water tank', summary: 'A family gets clean water.', body: 'The story body.', pillar_id: 'basic-needs' }).expect(303);
  const storyId = story.headers.location.match(/content\/([a-f0-9-]{36})/)[1];
  await editor.post(`/admin/content/${storyId}/submit`).type('form').send({ _csrf: editorToken, version: '2', number: '1' }).expect(303);
  await admin.post(`/admin/content/${storyId}/publish`).type('form').send({ _csrf: adminToken, version: '3', number: '1' }).expect(409).expect(/Active recorded consent/);
  await request(app).get('/stories/a-new-water-tank').expect(404);
  await editor.post(`/admin/content/${storyId}/story-consents`).type('form').send({ _csrf: editorToken, consent_confirmed: 'yes', person_name: 'Synthetic child', subject_is_child: 'yes', consented_at: '2026-11-29' }).expect(400);
  await editor.post(`/admin/content/${storyId}/story-consents`).type('form').send({ _csrf: editorToken, consent_confirmed: 'yes', person_name: 'Synthetic child', consented_by: 'Synthetic guardian', subject_is_child: 'yes', guardian_consent: 'yes', consented_at: '2026-11-29' }).expect(303);
  const storyConsent = await db('story_consents').where({ content_item_id: storyId }).first();
  assert.equal(storyConsent.publication_consent_version, PUBLICATION_CONSENT_VERSION);
  await admin.post(`/admin/content/${storyId}/publish`).type('form').send({ _csrf: adminToken, version: '3', number: '1' }).expect(303);
  const storyPage = (await request(app).get('/stories/a-new-water-tank').expect(200)).text;
  assert.match(storyPage, /The story body\./); assert.doesNotMatch(storyPage, /Synthetic guardian/);
  assert.match((await request(app).get('/stories').expect(200)).text, /A new water tank/);
  assert.match((await request(app).get('/impact-map').expect(200)).text, /A new water tank/);
  await editor.post(`/admin/story-consents/${storyConsent.id}/withdraw`).type('form').send({ _csrf: editorToken }).expect(303);
  await request(app).get('/stories/a-new-water-tank').expect(404);
  assert.doesNotMatch((await request(app).get('/stories').expect(200)).text, /A new water tank/);
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
});

test('external APIs feed the exchange rate and field forecast, and pages fall back when they fail', async () => {
  const requests = [];
  let clock = Date.parse('2026-12-01T00:00:00Z'), mode = 'ok';
  const reply = body => ({ ok: true, status: 200, json: async () => body });
  const fakeFetch = async (url, { signal }) => {
    requests.push(url);
    if (mode === 'down') throw new Error('network down');
    if (mode === 'hang') return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    if (url.startsWith('https://open.er-api.com/')) return reply({ result: 'success', time_last_update_utc: 'Tue, 01 Dec 2026 00:02:31 +0000', rates: { USD: 1, SBD: 8.05 } });
    const daily = { time: ['2026-12-02', '2026-12-03', '2026-12-04'], weather_code: [61, 95, 1], precipitation_sum: [4.2, 41, 0], precipitation_probability_max: [80, 100, 5], wind_speed_10m_max: [12, 52, 9] };
    const count = new URL(url).searchParams.get('latitude').split(',').length;
    return reply(count === 1 ? { daily } : Array.from({ length: count }, () => ({ daily })));
  };
  const logs = [];
  const external = createExternal({ fetch: fakeFetch, now: () => clock, log: entry => logs.push(entry), timeoutMs: 50 });
  const { app: liveApp, sessionStore: liveSessions } = createApp({ config, db, external });
  try {
    // An approved business report, so the Businesses page has an SBD amount to convert.
    const business = await db('initiatives').where({ kind: 'business' }).first();
    await db('field_entries').insert({ id: crypto.randomUUID(), initiative_id: business.id, recorded_by: users.editor.id, occurred_on: '2026-11-20', entry_type: 'business_metrics', employees: 4, hours: 160, monthly_revenue: 8050, latitude: -9.43, longitude: 159.95, status: 'approved', submission_hash: 'external-test' });
    const user = users.admin, agent = request.agent(liveApp);
    const page = await agent.get('/login').expect(200);
    await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: user.email, password }).expect(302);
    const mfa = await agent.get('/login/mfa').expect(200);
    await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(user.email, user.secret).generate() }).expect(302);

    const dashboard = (await agent.get('/admin').expect(200)).text;
    assert.doesNotMatch(dashboard, /conditions-heading|forecast|Thunderstorms/);
    assert.equal(requests.length,0,'Overview does not fetch external conditions');
    await external.rate({wait:true}); await external.weather([]);

    const weatherUrl = new URL(requests.find(url => url.startsWith('https://api.open-meteo.com/')));
    assert.equal(weatherUrl.searchParams.get('timezone'), 'Pacific/Guadalcanal');
    assert.ok(!weatherUrl.search.includes('159.95'), 'raw field GPS is never sent; only project-level public coordinates');
    // Public pages use the cached rate without waiting.
    const businesses = (await request(liveApp).get('/businesses').expect(200)).text;
    assert.match(businesses, /≈ USD 1,000/); assert.match(businesses, /ExchangeRate-API/);
    assert.match((await request(liveApp).get(`/initiatives/${business.slug}`).expect(200)).text, /≈ USD 1,000/);

    // Cached: a second dashboard load inside the cache window makes no new requests.
    const before = requests.length;
    await agent.get('/admin').expect(200);
    assert.equal(requests.length, before);

    // After the cache expires and the services fail, staff see the last known values, marked as older.
    clock += 13 * 3600 * 1000; mode = 'down';
    const stale = (await agent.get('/admin').expect(200)).text;
    assert.doesNotMatch(stale, /conditions-heading|forecast/);
    assert.equal((await external.rate({wait:true})).stale,true); assert.equal((await external.weather([])).stale,true);
    assert.ok(logs.some(entry => entry.event === 'external.failed'));

    // A slow service is cut off by the timeout, and a fresh app with no cached values shows plain fallbacks.
    mode = 'hang';
    const empty = createApp({ config, db, external: createExternal({ fetch: fakeFetch, timeoutMs: 50 }) });
    try {
      const fresh = request.agent(empty.app);
      const login = await fresh.get('/login').expect(200);
      await fresh.post('/login').type('form').send({ _csrf: csrf(login.text), email: users.editor.email, password }).expect(302);
      const code = await fresh.get('/login/mfa').expect(200);
      await fresh.post('/login/mfa').type('form').send({ _csrf: csrf(code.text), token: totp(users.editor.email, users.editor.secret).generate() }).expect(302);
      const started = Date.now();
      const fallback = (await fresh.get('/admin').expect(200)).text;
      assert.ok(Date.now() - started < 2000, 'the dashboard does not hang on a slow service');
      assert.doesNotMatch(fallback, /conditions-heading|forecast/);
      assert.doesNotMatch((await request(empty.app).get('/businesses').expect(200)).text, /≈ USD/);
    } finally { await empty.sessionStore.close(); }
  } finally { await liveSessions.close(); }
});

test('Stripe donations: checkout, confirmed thank-you, signed webhook, idempotent recording and staff view', async () => {
  await db.raw('TRUNCATE donations');
  // Without a key the Give box keeps the donor inquiry path.
  const plain = request.agent(app);
  assert.match((await plain.get('/').expect(200)).text, /action="\/contact"/);
  const token = csrf((await plain.get('/login').expect(200)).text);
  const fallback = await plain.post('/donate').type('form').send({ _csrf: token, amount: '50', frequency: 'once' }).expect(303);
  assert.equal(fallback.headers.location, '/contact?type=donor&amount=50&frequency=once');

  // A fake Stripe API: records requests and answers like Stripe does.
  const calls = [];
  let failCheckout = false;
  const sessions = {
    cs_test_monthly: { id: 'cs_test_monthly', object: 'checkout.session', status: 'complete', payment_status: 'paid', mode: 'subscription', amount_total: 7500, currency: 'usd', livemode: false, subscription: 'sub_123', customer_details: { email: 'Giver@Example.test', name: 'Generous Giver', address: { country: 'NZ' } } },
    cs_test_unpaid: { id: 'cs_test_unpaid', object: 'checkout.session', status: 'open', payment_status: 'unpaid', mode: 'payment', amount_total: 2500, currency: 'usd', livemode: false, customer_details: null },
  };
  const fakeFetch = async (url, init) => {
    calls.push({ url, ...init });
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (init.method === 'POST' && url.endsWith('/checkout/sessions')) return failCheckout ? json(500, { error: { type: 'api_error', message: 'details hidden' } }) : json(200, { id: 'cs_test_monthly', url: 'https://checkout.stripe.com/c/pay/cs_test_monthly' });
    const id = url.split('/').pop();
    return sessions[id] ? json(200, sessions[id]) : json(404, { error: { type: 'invalid_request_error' } });
  };
  const webhookSecret = 'whsec_test_secret';
  const stripe = createStripe({ secretKey: 'sk_test_fake123', webhookSecret, fetch: fakeFetch });
  const live = createApp({ config, db, external: offline(), stripe });
  try {
    const visitor = request.agent(live.app);
    const home = (await visitor.get('/').expect(200)).text;
    assert.match(home, /action="\/donate"/); assert.match(home, /Test mode: no real money is charged/);
    const homeToken = csrf(home);
    await visitor.post('/donate').type('form').send({ _csrf: homeToken, amount: 'other', other_amount: '0' }).expect(400);
    await visitor.post('/donate').type('form').send({ amount: '50' }).expect(403); // CSRF still required

    // A monthly gift creates a subscription Checkout Session and sends the visitor to Stripe.
    const go = await visitor.post('/donate').type('form').send({ _csrf: homeToken, amount: 'other', other_amount: '75', frequency: 'monthly' }).expect(303);
    assert.equal(go.headers.location, 'https://checkout.stripe.com/c/pay/cs_test_monthly');
    const created = new URLSearchParams(calls.at(-1).body);
    assert.equal(calls.at(-1).headers.authorization, 'Bearer sk_test_fake123');
    assert.ok(calls.at(-1).headers['idempotency-key']);
    assert.equal(created.get('mode'), 'subscription');
    assert.equal(created.get('line_items[0][price_data][unit_amount]'), '7500');
    assert.equal(created.get('line_items[0][price_data][recurring][interval]'), 'month');
    assert.match(created.get('success_url'), /\/donate\/thank-you\?session_id=\{CHECKOUT_SESSION_ID\}$/);
    // If Stripe fails, the visitor still lands on the donor form.
    failCheckout = true;
    const down = await visitor.post('/donate').type('form').send({ _csrf: homeToken, amount: '25', frequency: 'once' }).expect(303);
    assert.equal(down.headers.location, '/contact?type=donor&amount=25&frequency=once&payment=unavailable');

    // The thank-you page asks Stripe for the session, then records the gift once and adds the donor to the CRM.
    const thanks = (await visitor.get('/donate/thank-you?session_id=cs_test_monthly').expect(200)).text;
    assert.match(thanks, /Thank you for your gift/); assert.match(thanks, /\$75/); assert.match(thanks, /test-mode gift/);
    await visitor.get('/donate/thank-you?session_id=cs_test_monthly').expect(200);
    const gifts = await db('donations');
    assert.equal(gifts.length, 1);
    assert.deepEqual([gifts[0].frequency, gifts[0].amount_cents, gifts[0].donor_email, gifts[0].livemode], ['monthly', 7500, 'giver@example.test', false]);
    const donor = await db('contacts').where({ email: 'giver@example.test' }).first();
    assert.equal(donor.type, 'donor'); assert.equal(gifts[0].contact_id, donor.id);
    assert.equal((await db('contact_notes').where({ contact_id: donor.id })).length, 1);
    // Unpaid or unknown sessions are never recorded.
    assert.match((await visitor.get('/donate/thank-you?session_id=cs_test_unpaid').expect(200)).text, /couldn’t confirm/);
    await visitor.get('/donate/thank-you?session_id=not-a-session').expect(200);
    assert.equal((await db('donations').count('* as count').first()).count, '1');

    // Webhook: only correctly signed, recent events are accepted, and replays record nothing new.
    const event = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { ...sessions.cs_test_monthly, id: 'cs_test_onetime', mode: 'payment', amount_total: 5000, payment_intent: 'pi_1', subscription: null } } });
    const sign = (body, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac('sha256', webhookSecret).update(`${t}.${body}`).digest('hex')}`;
    await request(live.app).post('/stripe/webhook').set('content-type', 'application/json').set('stripe-signature', 't=1,v1=bad').send(event).expect(400);
    await request(live.app).post('/stripe/webhook').set('content-type', 'application/json').set('stripe-signature', sign(event, Math.floor(Date.now() / 1000) - 600)).send(event).expect(400);
    await request(live.app).post('/stripe/webhook').set('content-type', 'application/json').set('stripe-signature', sign(event)).send(event).expect(200);
    await request(live.app).post('/stripe/webhook').set('content-type', 'application/json').set('stripe-signature', sign(event)).send(event).expect(200);
    assert.equal((await db('donations').where({ stripe_session_id: 'cs_test_onetime' })).length, 1);
    assert.equal((await db('contact_notes').where({ contact_id: donor.id })).length, 2);
    assert.equal((await db('audit_events').where({ action: 'donation.received' })).length, 2);

    // Staff see gifts (no card data exists to show); signed-out visitors cannot.
    await request(live.app).get('/admin/donations').expect(302);
    const staff = request.agent(live.app);
    const login = await staff.get('/login').expect(200);
    await staff.post('/login').type('form').send({ _csrf: csrf(login.text), email: users.viewer.email, password }).expect(302);
    const mfa = await staff.get('/login/mfa').expect(200);
    await staff.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(users.viewer.email, users.viewer.secret).generate() }).expect(302);
    const list = (await staff.get('/admin/donations').expect(200)).text;
    assert.match(list, /\$125/); assert.match(list, /Generous Giver/); assert.match(list, /Test mode: \$125 · 2 gifts, no real money/);
    assert.match((await staff.get('/admin').expect(200)).text, /given online/);
  } finally { await live.sessionStore.close(); await db.raw('TRUNCATE donations'); }
});

test('bank-debit gifts are recorded only once the money clears, for one-time and monthly gifts', async () => {
  const { recordDonation } = require('../src/donations');
  const base = { object: 'checkout.session', status: 'complete', amount_total: 4000, currency: 'usd', livemode: false, customer_details: { email: 'ach.donor@example.test', name: 'ACH Donor' }, metadata: {} };
  for (const mode of ['payment', 'subscription']) {
    const id = `cs_test_ach${mode}`;
    assert.equal(await recordDonation(db, { ...base, id, mode, payment_status: 'unpaid' }), null, `${mode}: pending bank debit is not a gift yet`);
    assert.equal(await db('donations').where({ stripe_session_id: id }).first(), undefined);
    const gift = await recordDonation(db, { ...base, id, mode, payment_status: 'paid' });
    assert.equal(gift.frequency, mode === 'subscription' ? 'monthly' : 'once');
  }
  await db('donations').whereIn('stripe_session_id', ['cs_test_achpayment', 'cs_test_achsubscription']).del();
});

test('admins edit more page text and page photos, can publish directly, and photos stay private until published', async () => {
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
  const { agent: editor, token: editorToken } = await login('editor');
  const { agent: admin, token: adminToken } = await login('admin');
  const { agent: viewer, token: viewerToken } = await login('viewer');
  const list = (await admin.get('/admin/content').expect(200)).text;
  assert.match(list, /Focus area · Education/); assert.match(list, /Contact teams/); assert.match((await admin.get('/admin/content?section=photos').expect(200)).text, /Home · Banner/);

  // Focus-area text: an admin saves and publishes in one step; it shows on the home page and Our work.
  const form = (await admin.get('/admin/content/page/focus-education/edit').expect(200)).text;
  assert.match(form, /Item 1 title/); assert.match(form, /Save and publish now/);
  const fields = { _csrf: adminToken, version: '1', heading: 'Room to learn and grow.', intro: 'New education intro.', summary: 'New summary.', item0_title: 'Tuition help', item0_text: 'Fees from nursery to Form 7.', item1_title: 'Church funds', item1_text: 'P-13 funds.', item2_title: 'Essentials', item2_text: 'Uniforms and books.', item3_title: 'Mentoring', item3_text: 'Growth.' };
  const direct = await admin.post('/admin/content/page/focus-education').type('form').send({ ...fields, publish_now: 'yes' }).expect(303);
  assert.match(direct.headers.location, /published=1/);
  const focusId = direct.headers.location.match(/content\/([a-f0-9-]{36})/)[1];
  assert.match((await request(app).get('/').expect(200)).text, /Room to learn and grow\./);
  assert.match((await request(app).get('/our-work').expect(200)).text, /Tuition help/);
  // Our work's 01/02/03 bar switches focus areas as tabs; each chapter also links to the next one.
  const ourWork = (await request(app).get('/our-work').expect(200)).text;
  assert.match(ourWork, /src="\/assets\/work-tabs\.js\?v=/);
  assert.match(ourWork, /<div class="ow-open ow-bleed" data-pin data-static>/);
  assert.match(ourWork, /href="#basic-needs" data-next-chapter>Next focus area: Water &amp; shelter →/);
  assert.doesNotMatch(ourWork, /href="#education" data-next-chapter/);
  const directAudit = await db('audit_events').where({ entity_id: focusId, action: 'content.published' }).first();
  assert.equal(directAudit.detail.without_review, true);
  // Editors can save but not publish without review.
  await editor.post(`/admin/content/${focusId}`).type('form').send({ ...fields, _csrf: editorToken, version: '3', heading: 'Editor heading.', publish_now: 'yes' }).expect(403);
  assert.equal((await db('content_revisions').where({ item_id: focusId }).orderBy('number', 'desc').first()).state, 'draft');
  assert.doesNotMatch((await request(app).get('/').expect(200)).text, /Editor heading/);

  // Contact teams: emails are checked, and an empty optional name keeps the team label.
  const teams = { _csrf: adminToken, version: '1', donor_team: 'Our giving team', donor_name: '', donor_email: 'not-an-email', donor_helps: 'Gifts', university_team: 'Our university partnerships team', university_name: '', university_email: '', university_helps: 'Student projects', business_team: 'Our business partnerships team', business_name: '', business_email: '', business_helps: 'Mentoring' };
  assert.match((await admin.post('/admin/content/page/contact-teams').type('form').send(teams).expect(400)).text, /Enter a valid email/);
  await admin.post('/admin/content/page/contact-teams').type('form').send({ ...teams, donor_email: 'Giving@Example.test', publish_now: 'yes' }).expect(303);
  const contactPage = (await request(app).get('/contact?type=donor').expect(200)).text;
  assert.match(contactPage, /Our giving team/); assert.match(contactPage, /giving@example\.test/);

  // Photos: uploads are resized to WebP and saved as a private draft.
  const png = await sharp({ create: { width: 2000, height: 1400, channels: 3, background: { r: 30, g: 120, b: 60 } } }).png().toBuffer();
  await viewer.post('/admin/content/photo/home-hero/upload?alt=x&version=1').set('x-csrf-token', viewerToken).set('content-type', 'image/png').send(png).expect(403);
  await editor.post('/admin/content/photo/home-hero/upload?alt=x&version=1').set('x-csrf-token', editorToken).set('content-type', 'image/png').send(Buffer.from('not an image')).expect(400);
  const upload = await editor.post('/admin/content/photo/home-hero/upload?alt=A%20new%20banner%20photo&version=1').set('x-csrf-token', editorToken).set('content-type', 'image/png').send(png).expect(200);
  const photoId = upload.body.redirect.match(/content\/([a-f0-9-]{36})/)[1];
  const draft = await db('content_revisions').where({ item_id: photoId }).first();
  assert.match(draft.fields.object_key, /^[a-f0-9-]{36}\.webp$/);
  const stored = await sharp(await fs.readFile(path.join(directory, draft.fields.object_key))).metadata();
  assert.deepEqual([stored.format, stored.width, stored.height], ['webp', 1600, 1067]);
  await request(app).get(`/site-photo/${draft.id}`).expect(404);
  await editor.get(`/site-photo/${draft.id}`).expect(200).expect('Content-Type', /webp/);
  assert.doesNotMatch((await request(app).get('/').expect(200)).text, /site-photo/);
  // A form post can't point the photo at another stored file: the key only comes from an upload.
  // Adjusting (focus point and zoom) re-crops the kept original on the server; forged keys are ignored.
  assert.match(draft.fields.source_key, /^[a-f0-9-]{36}\.webp$/);
  assert.deepEqual([draft.fields.focus_x, draft.fields.focus_y, draft.fields.zoom], [50, 50, 1]);
  await editor.post(`/admin/content/${photoId}`).type('form').send({ _csrf: editorToken, version: '2', alt: 'Changed description', object_key: 'someone-elses-file.webp', source_key: 'someone-elses-file.webp', focus_x: '20', focus_y: '80', zoom: '9' }).expect(303);
  const altOnly = await db('content_revisions').where({ item_id: photoId, number: 2 }).first();
  assert.equal(altOnly.fields.source_key, draft.fields.source_key); assert.notEqual(altOnly.fields.object_key, 'someone-elses-file.webp');
  assert.deepEqual([altOnly.fields.focus_x, altOnly.fields.focus_y, altOnly.fields.zoom, altOnly.fields.alt], [20, 80, 3, 'Changed description']);
  const adjusted = await sharp(await fs.readFile(path.join(directory, altOnly.fields.object_key))).metadata();
  assert.deepEqual([adjusted.width, adjusted.height], [1600, 1067]);
  await editor.get(`/admin/content/photo-original/${altOnly.id}`).expect(200).expect('Content-Type', /webp/);
  await request(app).get(`/admin/content/photo-original/${altOnly.id}`).expect(302);
  // Photos never replaced can be adjusted too: the bundled file is the original.
  assert.match((await editor.get('/admin/content/photo/about-team/edit').expect(200)).text, /<form method="post" action="\/admin\/content\/photo\/about-team"/);
  const bundled = await editor.post('/admin/content/photo/about-team').type('form').send({ _csrf: editorToken, version: '1', alt: 'The team', focus_x: '50', focus_y: '30', zoom: '1.5' }).expect(303);
  const bundledRevision = await db('content_revisions').where({ item_id: bundled.headers.location.match(/content\/([a-f0-9-]{36})/)[1] }).first();
  assert.equal(bundledRevision.fields.source_key, '');
  const bundledSize = await sharp(await fs.readFile(path.join(directory, bundledRevision.fields.object_key))).metadata();
  assert.deepEqual([bundledSize.width, bundledSize.height, bundledRevision.fields.zoom], [1200, 800, 1.5]);
  // After review and publishing, the page uses the new photo and description for everyone.
  await editor.post(`/admin/content/${photoId}/submit`).type('form').send({ _csrf: editorToken, version: '3', number: '2' }).expect(303);
  await admin.post(`/admin/content/${photoId}/publish`).type('form').send({ _csrf: adminToken, version: '4', number: '2' }).expect(303);
  const home = (await request(app).get('/').expect(200)).text;
  assert.match(home, new RegExp(`src="/site-photo/${altOnly.id}"`)); assert.match(home, /alt="Changed description"/);
  await request(app).get(`/site-photo/${altOnly.id}`).expect(200).expect('Content-Type', /webp/);
  // Going back to the original photo restores the bundled file.
  await admin.post(`/admin/content/${photoId}/unpublish`).type('form').send({ _csrf: adminToken, version: '5' }).expect(303);
  assert.match((await request(app).get('/').expect(200)).text, /src="\/assets\/images\/home-hero\.webp"/);
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
});

test('edit mode outlines editable parts for editors, opens the right editor in a panel, and stays invisible to visitors', async () => {
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
  const { agent: editor, token: editorToken } = await login('editor');
  const { agent: viewer, token: viewerToken } = await login('viewer');
  // Off by default; viewers can't turn it on; editors can, and it returns them to the page they were on.
  assert.doesNotMatch((await editor.get('/').expect(200)).text, /data-edit=/);
  await viewer.post('/admin/edit-mode').type('form').send({ _csrf: viewerToken, return_to: '/' }).expect(403);
  const on = await editor.post('/admin/edit-mode').type('form').send({ _csrf: editorToken, return_to: '/our-work' }).expect(303);
  assert.equal(on.headers.location, '/our-work');
  await editor.post('/admin/edit-mode').type('form').send({ _csrf: editorToken, return_to: '//evil.example' }).expect(303).expect('location', '/').then(() => editor.post('/admin/edit-mode').type('form').send({ _csrf: editorToken, return_to: '/' }));
  const home = (await editor.get('/').expect(200)).text;
  assert.match(home, /class="edit-mode-banner"/); assert.match(home, /EDIT MODE IS ON/);
  for (const target of ['page:home-hero', 'photo:home-hero', 'page:focus-education']) assert.match(home, new RegExp(`data-edit="${target}"`));
  assert.match((await editor.get('/our-work').expect(200)).text, /data-edit="photo:work-education"/);
  assert.match(home, /src="\/assets\/edit-mode\.js\?v=[a-f0-9]{10}"/);
  assert.match((await editor.get('/get-involved').expect(200)).text, /data-edit="page:contact-teams"/);
  // Visitors and viewers never see edit outlines.
  assert.doesNotMatch((await request(app).get('/').expect(200)).text, /data-edit=|class="edit-mode-banner"/);
  assert.doesNotMatch((await viewer.get('/').expect(200)).text, /data-edit=/);

  // The Edit button opens the matching editor in the compact panel layout.
  const open = await editor.get('/admin/content/open?target=page:focus-education&embed=1').expect(303);
  assert.equal(open.headers.location, '/admin/content/page/focus-education/edit?embed=1');
  const panel = (await editor.get(open.headers.location).expect(200)).text;
  assert.match(panel, /<body class=embed>/); assert.doesNotMatch(panel, /class="site-header"/); assert.match(panel, /name="embed" value="1"/);
  await editor.get('/admin/content/open?target=nope:thing').expect(404);
  // Saving in the panel stays in the panel and tells the page which draft to preview.
  const saved = await editor.post('/admin/content/page/focus-education').type('form').send({ _csrf: editorToken, embed: '1', version: '1', heading: 'Panel heading.', intro: 'Intro.', summary: 'Summary.', item0_title: 'A', item0_text: 'a', item1_title: 'B', item1_text: 'b', item2_title: 'C', item2_text: 'c', item3_title: 'D', item3_text: 'd' }).expect(303);
  assert.match(saved.headers.location, /\?saved=1&embed=1$/);
  const after = (await editor.get(saved.headers.location).expect(200)).text;
  const draft = await db('content_revisions').orderBy('created_at', 'desc').first();
  assert.match(after, new RegExp(`data-embed-status="saved" data-preview-id="${draft.id}"`));
  assert.match((await editor.get(`/?preview=${draft.id}`).expect(200)).text, /Panel heading\./);
  assert.doesNotMatch((await request(app).get('/').expect(200)).text, /Panel heading/);
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
});

test('all fixed page wording and content figures are editable, and unedited wording keeps its default', async () => {
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
  const { SECTIONS } = require('../src/site-sections');
  // Every public page's fixed wording is registered from its t() calls.
  for (const page of ['home', 'about', 'work', 'impact', 'businesses', 'pitch', 'involved', 'contact', 'accountability', 'shared']) assert.ok(SECTIONS[`copy-${page}`]?.fields.length > 0, page);
  // Form consent sentences are editable too (the privacy notice version stays fixed in code).
  assert.ok(SECTIONS['copy-contact'].fields.some(f => f.default.startsWith('I agree that SRCA may store these details')), 'contact consent is editable');
  assert.ok(SECTIONS['copy-pitch'].fields.some(f => f.default.startsWith('I agree that SRCA may store my idea')), 'pitch consent is editable');
  const homeWords = SECTIONS['copy-home'].fields;
  const heading = homeWords.find(f => f.default === 'Find your way to help.');
  assert.ok(heading, 'home paths heading is editable');
  const { agent: admin, token } = await login('admin');
  const before = (await request(app).get('/').expect(200)).text;
  assert.match(before, /Find your way to help\./);
  // Change one phrase; everything else on the page keeps its default.
  await admin.post('/admin/content/page/copy-home').type('form').send({ _csrf: token, version: '1', [heading.name]: 'Choose how you’d like to help.', publish_now: 'yes' }).expect(303);
  const after = (await request(app).get('/').expect(200)).text;
  assert.match(after, /Choose how you’d like to help\./); assert.doesNotMatch(after, /Find your way to help\./);
  assert.match(after, /Donate to SRCA/);
  // Figures from SRCA's records are editable too, with their source.
  await admin.post('/admin/content/page/glance-figures').type('form').send({ _csrf: token, version: '1', stat0_value: '1,024', source: 'SR&C program data, December 2026', publish_now: 'yes' }).expect(303);
  const glance = (await request(app).get('/').expect(200)).text;
  assert.match(glance, /1,024/); assert.match(glance, /SR&amp;C program data, December 2026/);
  // Edit mode's banner opens the wording for the page being viewed.
  await admin.post('/admin/edit-mode').type('form').send({ _csrf: token, return_to: '/' }).expect(303);
  assert.match((await admin.get('/accountability').expect(200)).text, /data-edit-all="page:copy-accountability"/);
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
});

test('field photos resume after interruptions without duplicates, and staff resolve sync conflicts with originals kept', async () => {
  const { agent: editor, token } = await login('editor');
  const { agent: viewer, token: viewerToken } = await login('viewer');
  const photoId = crypto.randomUUID();
  const body = entry({ photos: [{ id: photoId, altText: 'A water tank', hasPeople: false }] });
  await editor.post('/api/field/entries').set('X-CSRF-Token', token).send(body).expect(201);
  // A noisy image is large enough to need several chunks.
  const image = await sharp({ create: { width: 900, height: 900, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).png().toBuffer();
  assert.ok(image.length > 600 * 1024 && image.length < 5 * 1024 * 1024);
  const url = `/api/field/entries/${body.id}/photos/${photoId}/upload`;
  const send = (offset, bytes, agent = editor, csrfToken = token) => agent.patch(url).set('X-CSRF-Token', csrfToken).set('Content-Type', 'application/offset+octet-stream')
    .set('Upload-Offset', String(offset)).set('Upload-Length', String(image.length)).send(bytes);
  await viewer.get(url).expect(403);
  assert.deepEqual((await editor.get(url).expect(200)).body, { uploaded: false, received: 0, total: null });
  // First chunk arrives, then the connection drops. A retry from the wrong place is refused with the right offset.
  const first = await send(0, image.subarray(0, 300 * 1024)).expect(200);
  assert.equal(first.body.received, 300 * 1024);
  const wrong = await send(100, image.subarray(100, 200)).expect(409);
  assert.equal(wrong.body.received, 300 * 1024);
  await send(300 * 1024, image.subarray(300 * 1024, 301 * 1024), viewer, viewerToken).expect(403);
  // The device asks how much the server has, then resumes from there.
  const status = (await editor.get(url).expect(200)).body;
  assert.deepEqual([status.uploaded, status.received, status.total], [false, 300 * 1024, image.length]);
  let offset = status.received, last;
  while (offset < image.length) {
    last = await send(offset, image.subarray(offset, Math.min(offset + 512 * 1024, image.length))).expect(200);
    offset = last.body.received;
  }
  assert.equal(last.body.uploaded, true);
  // Finished exactly once: repeats are harmless, partial bytes are gone, one stored photo and one audit event.
  assert.equal((await send(0, image.subarray(0, 10))).body.duplicate, true);
  assert.equal((await editor.get(url).expect(200)).body.uploaded, true);
  const asset = await db('entry_assets').where({ id: photoId }).first();
  assert.ok(asset.uploaded_at); assert.match(asset.object_key,/^[a-f0-9-]+\.webp$/);
  assert.equal((await sharp(await fs.readFile(path.join(directory, asset.object_key))).metadata()).format, 'webp');
  assert.equal((await db('photo_uploads').count('* as n').first()).n, '0');
  assert.equal((await db('audit_events').where({ action: 'field.photo-uploaded', entity_id: photoId })).length, 1);

  // Conflicts: a different version is kept once, however often the phone retries.
  const changed = { ...body, note: 'Updated note from the phone', peopleServed: 12 };
  const conflict = await editor.post('/api/field/entries').set('X-CSRF-Token', token).send(changed).expect(409);
  assert.equal((await editor.post('/api/field/entries').set('X-CSRF-Token', token).send(changed).expect(409)).body.conflictId, conflict.body.conflictId);
  assert.equal((await db('sync_conflicts').where({ entry_id: body.id })).length, 1);
  await viewer.get('/admin/conflicts').expect(403);
  const compare = (await editor.get(`/admin/conflicts/${conflict.body.conflictId}`).expect(200)).text;
  assert.match(compare, /Updated note from the phone/); assert.match(compare, /Different/);
  assert.match(compare, /Save decision/);
  await viewer.post(`/admin/conflicts/${conflict.body.conflictId}/resolve`).type('form').send({ _csrf: viewerToken, choice: 'incoming', version: '1' }).expect(403);
  await editor.post(`/admin/conflicts/${conflict.body.conflictId}/resolve`).type('form').send({ _csrf: token, choice: 'incoming', version: '7' }).expect(409);
  await editor.post(`/admin/conflicts/${conflict.body.conflictId}/resolve`).type('form').send({ _csrf: token, choice: 'incoming', version: '1', note: 'Phone had the corrected count' }).expect(303);
  const updated = await db('field_entries').where({ id: body.id }).first();
  assert.deepEqual([updated.note, updated.people_served, updated.version, updated.status], ['Updated note from the phone', 12, 2, 'pending']);
  const resolved = await db('sync_conflicts').where({ id: conflict.body.conflictId }).first();
  assert.equal(resolved.resolution, 'used_incoming'); assert.equal(resolved.previous.note, body.note); assert.equal(resolved.previous.people_served, body.peopleServed);
  assert.ok(await db('audit_events').where({ action: 'field.conflict-resolved', entity_id: body.id }).first());
  await editor.post(`/admin/conflicts/${conflict.body.conflictId}/resolve`).type('form').send({ _csrf: token, choice: 'current', version: '2' }).expect(409);
  // The phone's version is now the entry, so its next sync is a plain duplicate.
  assert.equal((await editor.post('/api/field/entries').set('X-CSRF-Token', token).send(changed).expect(200)).body.duplicate, true);
  // Keeping the current version: the phone is told, so it can stop resending.
  const third = { ...changed, note: 'An older edit' };
  const second = await editor.post('/api/field/entries').set('X-CSRF-Token', token).send(third).expect(409);
  await editor.post(`/admin/conflicts/${second.body.conflictId}/resolve`).type('form').send({ _csrf: token, choice: 'current', version: '2' }).expect(303);
  const told = await editor.post('/api/field/entries').set('X-CSRF-Token', token).send(third).expect(409);
  assert.equal(told.body.resolution, 'kept_current'); assert.match(told.body.error, /Staff kept the other version/);
  assert.equal((await db('field_entries').where({ id: body.id }).first()).note, 'Updated note from the phone');
});

test('business pitches validate, save privately with a reference, and only editors can review them', async () => {
  const page = await request(app).get('/businesses').expect(200);
  assert.match(page.text, /href="\/businesses\/pitch"/);
  const agent = request.agent(app);
  const form = await agent.get('/businesses/pitch').expect(200);
  const body = { _csrf: csrf(form.text), submitter_name: '<b>Island Founder</b>', phone: '', email: '', province: 'Malaita', title: 'Village solar charging', idea: 'Charge phones and lights from a solar kiosk.', customers: 'Families without power.', stage: 'idea', startup_cost_sbd: 'lots', jobs_estimate: '3' };
  const rejected = await agent.post('/businesses/pitch').type('form').send(body).expect(400);
  assert.match(rejected.text, /Give us a phone number or an email/);
  assert.match(rejected.text, /Enter the start-up cost as a number/);
  assert.match(rejected.text, /Please agree so we can store your idea/);
  assert.match(rejected.text, /value="&lt;b&gt;Island Founder&lt;\/b&gt;"/, 'typed values come back escaped');
  assert.equal((await db('business_pitches').count('* as count').first()).count, '0');
  const accepted = await agent.post('/businesses/pitch').type('form').send({ ...body, submitter_name: 'Island Founder', phone: '+677 555 0101', startup_cost_sbd: '4500', consent: 'yes' }).expect(303);
  const reference = accepted.headers.location.match(/ref=(BP-[A-Z2-9]{6})$/)?.[1];
  assert.ok(reference, 'the receipt carries a reference');
  assert.match((await agent.get(accepted.headers.location).expect(200)).text, new RegExp(reference));
  const pitch = await db('business_pitches').first();
  assert.equal(pitch.reference, reference);
  assert.equal(pitch.status, 'New');
  assert.equal(Number(pitch.startup_cost_sbd), 4500);
  assert.equal(pitch.privacy_notice_version, PRIVACY_NOTICE_VERSION);
  assert.doesNotMatch((await request(app).get('/businesses').expect(200)).text, /Village solar charging/, 'pitches are never public');
  await request(app).get('/admin/pitches').expect(302);
  const viewer = await login('viewer');
  assert.match((await viewer.agent.get('/admin/pitches').expect(200)).text, /Village solar charging/);
  await viewer.agent.post(`/admin/pitches/${pitch.id}/review`).type('form').send({ _csrf: viewer.token, status: 'Shortlisted', version: 1 }).expect(403);
  const editor = await login('editor');
  await editor.agent.post(`/admin/pitches/${pitch.id}/review`).type('form').send({ _csrf: editor.token, status: 'Shortlisted', staff_note: 'Call to discuss.', version: 1 }).expect(303);
  await editor.agent.post(`/admin/pitches/${pitch.id}/review`).type('form').send({ _csrf: editor.token, status: 'Not now', version: 1 }).expect(409);
  const reviewed = await db('business_pitches').where({ id: pitch.id }).first();
  assert.equal(reviewed.status, 'Shortlisted');
  assert.equal(reviewed.version, 2);
  assert.ok(await db('audit_events').where({ action: 'pitch.reviewed', entity_id: pitch.id }).first());
});

test('a filled honeypot looks accepted to bots but saves no inquiry, contact or pitch', async () => {
  await db('business_pitches').del();
  const agent = request.agent(app);
  const contactPage = await agent.get('/contact').expect(200);
  assert.match(contactPage.text, /name="website"/);
  const sent = await agent.post('/inquiries').type('form').send(inquiryInput({ _csrf: csrf(contactPage.text), email: 'bot@example.test', website: 'https://spam.example' })).expect(303);
  assert.match(sent.headers.location, /^\/contact\/thank-you/);
  assert.equal((await db('inquiries').count('* as count').first()).count, '0');
  assert.equal((await db('contacts').count('* as count').first()).count, '0');
  const pitchPage = await agent.get('/businesses/pitch').expect(200);
  assert.match(pitchPage.text, /name="website"/);
  const pitched = await agent.post('/businesses/pitch').type('form').send({ _csrf: csrf(pitchPage.text), submitter_name: 'Bot', phone: '+677 555 0199', province: 'Malaita', title: 'Spam', idea: 'Spam idea.', customers: 'Nobody.', stage: 'idea', consent: 'yes', website: 'https://spam.example' }).expect(303);
  assert.match(pitched.headers.location, /^\/businesses\/pitch\/thank-you/);
  assert.equal((await db('business_pitches').count('* as count').first()).count, '0');
});

test('inquiries are limited to 10 and pitches to 5 per visitor in a window, and blocked sends save nothing', async () => {
  await db('business_pitches').del();
  const agent = request.agent(app);
  const token = csrf((await agent.get('/contact').expect(200)).text);
  for (let n = 1; n <= 10; n += 1) {
    await agent.post('/inquiries').type('form').send(inquiryInput({ _csrf: token, email: `sender${n}@example.test` })).expect(303);
  }
  const blocked = await agent.post('/inquiries').type('form').send(inquiryInput({ _csrf: token, email: 'sender11@example.test' })).expect(429);
  assert.match(blocked.text, /Too many attempts/);
  assert.equal((await db('inquiries').count('* as count').first()).count, '10');
  assert.equal(await db('contacts').where({ email: 'sender11@example.test' }).first(), undefined);
  // Each form has its own counter, so a busy contact form does not block pitches.
  const pitch = n => ({ _csrf: token, submitter_name: `Founder ${n}`, phone: `+677 555 01${10 + n}`, province: 'Guadalcanal', title: `Idea ${n}`, idea: 'A synthetic business idea.', customers: 'Local families.', stage: 'idea', consent: 'yes' });
  for (let n = 1; n <= 5; n += 1) await agent.post('/businesses/pitch').type('form').send(pitch(n)).expect(303);
  await agent.post('/businesses/pitch').type('form').send(pitch(6)).expect(429);
  assert.equal((await db('business_pitches').count('* as count').first()).count, '5');
  // Once the window has passed, the visitor can send again.
  await db('request_limits').update({ reset_at: db.raw("now() - interval '1 second'") });
  await agent.post('/inquiries').type('form').send(inquiryInput({ _csrf: token, email: 'later@example.test' })).expect(303);
  await db('business_pitches').del();
});

test('field app canonical URL redirects once and serves the signed-in field workspace', async () => {
  await request(app).get('/field').expect(302).expect('Location', '/field/');
  await request(app).get('/field/').expect(302).expect('Location', '/login?next=field');
  const { agent } = await login('editor');
  const page = await agent.get('/field/').expect(200);
  assert.match(page.text, /id="entry-form"/);
  await agent.get('/field').redirects(2).expect(200);
});
test('database recovery is visible only to signed-in administrators', async () => {
  await request(app).get('/admin/database-recovery').expect(302);
  const viewer = await login('viewer');
  const guide = await viewer.agent.get('/admin/help').expect(200);
  assert.doesNotMatch(guide.text, /href="\/admin\/database-recovery"/);
  await viewer.agent.get('/admin/database-recovery').expect(403);
  const editor = await login('editor');
  await editor.agent.get('/admin/database-recovery').expect(403);
  const admin = await login('admin');
  // The test reset cascades from staff_users to communication_settings.
  await db('communication_settings').insert({ id: 1 }).onConflict('id').ignore();
  const adminGuide = await admin.agent.get('/admin/settings').expect(200);
  assert.match(adminGuide.text, /href="\/admin\/database-recovery"/);
  const recovery = await admin.agent.get('/admin/database-recovery').expect(200).expect('Cache-Control', 'no-store');
  assert.match(recovery.text, /Recovery is awaiting setup/);
  assert.doesNotMatch(recovery.text, /Open RDS snapshots in AWS/);
});

test('in-app recovery lists snapshots, confirms actions and guards the disposable copy', async () => {
  const snapshot = 'rds:srca-example-2026-12-03-04-22';
  const time = '2026-12-03T04:22:00Z';
  const target = 'db-EXAMPLE';
  const calls = [];
  let copy = null;
  const recovery = {
    status: async () => ({
      retention: 1, latest: time, target: copy,
      snapshots: [{ id: snapshot, createdAt: time, ready: true, type: 'automated' }],
    }),
    restore: async id => {
      calls.push(['restore', id]);
      copy = { resource: target, status: 'available', removable: true, snapshot: time, endpoint: 'private.rds.amazonaws.com' };
    },
    latest: async value => calls.push(['latest', value]),
    remove: async id => { calls.push(['remove', id]); copy = null; },
    verify: async id => { calls.push(['verify', id]); return { contacts: 1, inquiries: 2, reports: 3 }; },
  };
  const runtime = createApp({ config, db, recovery, external: offline() });
  const path = '/admin/database-recovery';
  try {
    await request(runtime.app).get(path).expect(302);
    const editor = await login('editor', runtime.app);
    await editor.agent.post(`${path}/restore`).type('form').send({ _csrf: editor.token, snapshot, confirm: 'yes' }).expect(403);
    const admin = await login('admin', runtime.app);
    const page = await admin.agent.get(path).expect(200).expect('Cache-Control', 'no-store');
    assert.match(page.text, /Recovery points/);
    assert.match(page.text, new RegExp(snapshot));
    assert.match(page.text, /Review latest available time/);
    const review = await admin.agent.get(`${path}/restore`).query({ snapshot }).expect(200);
    assert.match(review.text, /Restore a private copy/);
    assert.equal(calls.length, 0);
    await admin.agent.post(`${path}/restore`).type('form').send({ snapshot, confirm: 'yes' }).expect(403);
    await admin.agent.post(`${path}/restore`).type('form').send({ _csrf: admin.token, snapshot }).expect(400);
    assert.equal(calls.length, 0);
    await admin.agent.post(`${path}/restore`).type('form').send({ _csrf: admin.token, snapshot, confirm: 'yes' }).expect(303);
    assert.deepEqual(calls.shift(), ['restore', snapshot]);
    const pending = await admin.agent.get(path).expect(200);
    assert.match(pending.text, /available/i);
    assert.doesNotMatch(pending.text, /private\.rds\.amazonaws\.com|Review latest available time/);
    const verified = await admin.agent.post(`${path}/verify`).type('form').send({ _csrf: admin.token, target }).expect(200);
    assert.match(verified.text, /1 CRM contacts, 2 inquiries, and 3 field reports/);
    await admin.agent.get(`${path}/remove`).query({ target: 'db-OUTDATED' }).expect(409);
    await admin.agent.get(`${path}/remove`).query({ target }).expect(200);
    await admin.agent.post(`${path}/remove`).type('form').send({ _csrf: admin.token, target, confirm: 'yes' }).expect(303);
    await admin.agent.post(`${path}/latest`).type('form').send({ _csrf: admin.token, time, confirm: 'yes' }).expect(303);
    assert.deepEqual(calls, [['verify', target], ['remove', target], ['latest', time]]);
    const actions = await db('audit_events').where({ entity_type: 'database_recovery' }).orderBy('id').pluck('action');
    assert.deepEqual(actions, ['database_recovery.restore_requested', 'database_recovery.remove_requested', 'database_recovery.latest_requested']);
  } finally {
    await runtime.sessionStore.close();
  }
});
test('live restore dispatch requires the exact confirmed recovery time and a current admin', async () => {
  const time = '2026-12-03T04:22:00Z';
  const snapshot = 'rds:srca-example-2026-12-03-04-22';
  const calls = [], page = '/admin/database-recovery';
  const runtime = createApp({ config, db, external: offline(),
    recovery: { status: async () => ({ sourceStatus: 'available', retention: 1,
      latest: time, snapshots: [{ id: snapshot, createdAt: time, ready: true, type: 'automated' }], target: null }) },
    liveRecovery: { status: async () => null, start: async (...args) => calls.push(args) },
  });
  try {
    const admin = await login('admin', runtime.app);
    const preview = await admin.agent.get(`${page}/restore`).query({ snapshot }).expect(200);
    assert.match(preview.text, /Newer changes may be lost/);
    assert.match(preview.text, /Restore live database/);
    await admin.agent.post(`${page}/restore`).type('form').send({
      _csrf: admin.token, confirm: 'yes', snapshot, confirmed_time: '2026-12-03T04:19:00Z',
    }).expect(409);
    assert.equal(calls.length, 0);
    await admin.agent.post(`${page}/restore`).type('form').send({
      _csrf: admin.token, confirm: 'yes', snapshot, confirmed_time: time,
    }).expect(303).expect('Location', `${page}?notice=live`);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].slice(0, 3), ['snapshot', snapshot, time]);
    assert.equal(calls[0][3].role, 'admin');
    assert(calls[0][3].id);
  } finally { await runtime.sessionStore.close(); }
});

test('maintenance returns a distinct readiness status and stops requests before sessions and webhooks', async () => {
  const runtime = createApp({ config: { ...config, databaseRecoveryMaintenance: true }, db, external: offline() });
  try {
    await request(runtime.app).get('/readyz').expect(200, { status: 'maintenance' });
    await request(runtime.app).get('/admin/database-recovery').expect(503);
    await request(runtime.app).post('/stripe/webhook').send({}).expect(503).expect('Retry-After', '120');
    await request(runtime.app).post('/api/field/sync').send({}).expect(503);
  } finally { await runtime.sessionStore.close(); }
});

test('recovery checks and candidate preparation use the current PostgreSQL schema', async () => {
  const { Client } = require('pg');
  const { databaseFingerprint, prepareCandidate } = require('../scripts/live-database-recovery');
  const client = new Client({ connectionString: connection });
  await client.connect();
  try {
    const state = await databaseFingerprint(client);
    assert.ok(state.migrations.length);
    assert.ok(state.protections.consents);
    assert.ok(state.counters.length);
    await prepareCandidate(client, state);
    assert.equal((await databaseFingerprint(client)).protections.consents, state.protections.consents);
  } finally { await client.end(); }
});

test('errors use plain wording, link back, and keep a reviewer’s note on the entry', async () => {
  const { agent: admin, token } = await login('admin');
  // A database constraint error (note on a contact that doesn't exist) never shows SQL or internals.
  const missing = await admin.post(`/admin/contacts/${crypto.randomUUID()}/notes`).set('Referer', `${config.origin}/admin/contacts`).type('form').send({ _csrf: token, body: 'Hello' });
  assert.ok([400, 404].includes(missing.status), `status ${missing.status}`);
  assert.doesNotMatch(missing.text, /insert into|violates|constraint|syntax|relation "/i);
  assert.match(missing.text, /href="\/admin\/contacts">← Go back</);
  // Unreadable JSON gets plain wording.
  const parse = await admin.post('/api/crm/contacts/00000000-0000-4000-8000-000000000000/stage').set('X-CSRF-Token', token).set('content-type', 'application/json').send('{bad json');
  assert.equal(parse.status, 400); assert.doesNotMatch(parse.text, /Unexpected token|JSON at position/);

  // Review: a stale version or a rejection without a reason shows on the entry page, keeping the typed note.
  const initiative = await db('initiatives').first();
  const entryId = crypto.randomUUID();
  await db('field_entries').insert({ id: entryId, initiative_id: initiative.id, recorded_by: users.admin.id, occurred_on: db.raw('current_date'), entry_type: 'visit', location_unavailable_reason: 'Test', status: 'pending', submission_hash: crypto.randomBytes(16).toString('hex') });
  const page = (await admin.get(`/admin/entries/${entryId}`).expect(200)).text;
  assert.match(page, /Required when rejecting/);
  const noReason = await admin.post(`/admin/entries/${entryId}/review`).type('form').send({ _csrf: token, version: '1', status: 'rejected', review_note: '  ' }).expect(400);
  assert.match(noReason.text, /Add a short review note/); assert.match(noReason.text, /Review field entry/);
  const stale = await admin.post(`/admin/entries/${entryId}/review`).type('form').send({ _csrf: token, version: '7', status: 'approved', review_note: 'Looks good to me' }).expect(409);
  assert.match(stale.text, /Someone changed this entry/); assert.match(stale.text, />Looks good to me<\/textarea>/);
  await admin.post(`/admin/entries/${entryId}/review`).type('form').send({ _csrf: token, version: '1', status: 'rejected', review_note: 'Missing the photo' }).expect(303);
  assert.equal((await db('field_entries').where({ id: entryId }).first()).status, 'rejected');
  // A missing entry gets a page with a way back, not a bare "Not Found".
  assert.match((await admin.get(`/admin/entries/${crypto.randomUUID()}`).expect(404)).text, /Entry not found[\s\S]*href="\/admin\/review">← Go back/);

  // Going over a rate limit shows a readable page.
  const visitor = request.agent(app);
  const loginToken = csrf((await visitor.get('/login').expect(200)).text);
  let last;
  for (let i = 0; i < 22; i++) last = await visitor.post('/login').type('form').send({ _csrf: loginToken, email: 'nobody@example.test', password: 'not the password' });
  assert.equal(last.status, 429); assert.match(last.text, /Please wait a moment/); assert.match(last.text, /<html lang="en">/);
});

test('usability fixes: staff-only preview banner, jump links, waiting times oldest first, folded CRM filters', async () => {
  const visitor = (await request(app).get('/').expect(200)).text;
  assert.doesNotMatch(visitor, /class="preview-banner"/); assert.match(visitor, /class="site-header"/);
  const { agent: admin } = await login('admin');
  assert.match((await admin.get('/about').expect(200)).text, /class="preview-banner"/);
  assert.match((await request(app).get('/get-involved').expect(200)).text, /class="gi-jump"[\s\S]*href="#give"/);

  // Open work comes first, oldest first, with how long it has waited.
  const initiative = await db('initiatives').first();
  const add = (days, status, note) => db('field_entries').insert({ id: crypto.randomUUID(), initiative_id: initiative.id, recorded_by: users.admin.id, occurred_on: db.raw('current_date'), entry_type: 'visit', location_unavailable_reason: note, status, submission_hash: crypto.randomBytes(16).toString('hex'), created_at: db.raw(`now() - interval '${days} days'`) });
  await add(2, 'pending', 'newer'); await add(9, 'pending', 'older'); await add(1, 'approved', 'done');
  const review = (await admin.get('/admin/review?status=pending').expect(200)).text;
  assert.match(review, /<th>Waiting<\/th>/); assert.match(review, /class="waiting-long">9 days</);
  assert.ok(review.indexOf('9 days') < review.indexOf('2 days'), 'oldest first');

  const crm = (await admin.get('/admin/contacts?view=list').expect(200)).text;
  assert.match(crm, /<details class="more-filters" ><summary>More filters<\/summary>/);
  assert.match((await admin.get('/admin/contacts?view=list&owner=unassigned').expect(200)).text, /<details class="more-filters" open>/);
});

test('CSRF, anonymous access, and viewer/editor export permissions are enforced on the server', async () => {
  await request(app).post('/inquiries').send({}).expect(403);
  await request(app).get('/api/field/bootstrap').expect(401);
  await request(app).get('/admin').expect(302);
  const viewer = await login('viewer');
  await viewer.agent.post('/api/field/entries').set('X-CSRF-Token', viewer.token).send(entry()).expect(403);
  await viewer.agent.get('/admin/contacts/export').expect(403);
  const editor = await login('editor'); await editor.agent.get('/admin/contacts/export').expect(403);
  const admin = await login('admin'); await admin.agent.get('/admin/contacts/export').expect(200);
  assert.equal((await db('audit_events').where('action', 'crm.exported')).length, 1);
  assert.match(csvCell('  =HYPERLINK("x")'), /^"'/);
});
test('MFA is required and a previously used authenticator code cannot be replayed', async () => {
  const { agent, mfaToken } = await login(); await agent.get('/admin').expect(200);
  const second = request.agent(app), page = await second.get('/login');
  await second.post('/login').type('form').send({ _csrf: csrf(page.text), email: users.admin.email, password }).expect(302);
  await second.get('/admin').expect(302);
  const mfa = await second.get('/login/mfa');
  await second.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: mfaToken }).expect(401);
});
test('worksheet relations reference existing field entries through their new keys', async () => {
  const body = entry();
  const receipt = await submitEntry(db, users.editor, body);
  assert.equal(receipt.id, body.id);
  const field = await db('field_entries').where({ id: body.id }).first();
  assert.match(String(field.field_entry_key), /^[1-9][0-9]*$/);
  const [metric] = await db('metric_definition').insert({ metric_name: 'People served' }).returning('metric_key');
  await db('metric_observation').insert({
    field_entry_key: field.field_entry_key, metric_key: metric.metric_key, metric_value: 7
  });
  await assert.rejects(db('metric_observation').insert({
    field_entry_key: -1, metric_key: metric.metric_key, metric_value: 7
  }), { code: '23503' });
  await db('metric_observation').where({ metric_key: metric.metric_key }).delete();
  await db('metric_definition').where({ metric_key: metric.metric_key }).delete();
});
test('field location accepts complete coordinates or a nonblank reason', async () => {
  const withCoordinates = entry();
  const withoutCoordinates = entry({ latitude: null, longitude: null, locationUnavailableReason: 'GPS unavailable indoors' });
  await submitEntry(db, users.editor, withCoordinates);
  await submitEntry(db, users.editor, withoutCoordinates);
  const row = await db('field_entries').where({ id: withoutCoordinates.id }).first();
  assert.equal(row.location_unavailable_reason, 'GPS unavailable indoors');
  assert.equal(row.latitude, null);
  assert.equal(row.longitude, null);

  for (const values of [
    { latitude: null, longitude: null, location_unavailable_reason: null },
    { latitude: null, longitude: null, location_unavailable_reason: '   ' },
    { latitude: -9.43, longitude: null, location_unavailable_reason: 'Partial fix' }
  ]) {
    await assert.rejects(
      db('field_entries').where({ id: withCoordinates.id }).update(values),
      { code: '23514', constraint: 'field_entries_location_pair_or_reason_check' }
    );
  }
});
test('simultaneous retries create one entry; conflicting payloads preserve both versions', async () => {
  const body = entry();
  const receipts = await Promise.all(Array.from({ length: 5 }, () => submitEntry(db, users.editor, body)));
  assert.equal(receipts.filter(x => !x.duplicate).length, 1);
  assert.equal((await db('field_entries').count('* as count').first()).count, '1');
  const conflict = await submitEntry(db, users.editor, { ...body, peopleServed: 99 });
  assert.equal(conflict.conflict, true);
  assert.equal((await db('field_entries').first()).people_served, 7);
  assert.equal((await db('sync_conflicts').first()).candidate.peopleServed, 99);
});
test('ten replayed queued entries with photos arrive once, approval gates results, and withdrawal hides media', async () => {
  const { agent, token, user } = await login('editor');
  const photo = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'green' } }).png().toBuffer();
  let firstBody;
  for (let i = 0; i < 10; i++) {
    const consentId = crypto.randomUUID(), assetId = crypto.randomUUID();
    const body = entry({ photos: [{ id: assetId, altText: 'A consented adult at an example project', hasPeople: true }], consents: [{ id: consentId, personName: 'Example adult', consentedBy: 'Example adult', consentedAt: new Date().toISOString(), guardianConsent: false }] });
    firstBody ||= body;
    await agent.post('/api/field/entries').set('X-CSRF-Token', token).send(body).expect(201);
    await agent.post('/api/field/entries').set('X-CSRF-Token', token).send(body).expect(200);
    await agent.post(`/admin/entries/${body.id}/review`).type('form').send({ _csrf: token, version: 1, status: 'approved' }).expect(409);
    await agent.put(`/api/field/entries/${body.id}/photos/${assetId}`).set('X-CSRF-Token', token).set('Content-Type', 'image/png').send(photo).expect(200);
    await agent.put(`/api/field/entries/${body.id}/photos/${assetId}`).set('X-CSRF-Token', token).set('Content-Type', 'image/png').send(photo).expect(200);
    await request(app).get(`/media/${assetId}`).expect(404);
    await agent.post(`/admin/entries/${body.id}/review`).type('form').send({ _csrf: token, version: 1, status: 'approved' }).expect(303);
  }
  assert.equal((await db('field_entries').count('* as count').first()).count, '10');
  assert.equal((await db('entry_assets').count('* as count').first()).count, '10');
  assert.equal((await publicMetrics(db)).people, 70);
  await request(app).get(`/media/${firstBody.photos[0].id}`).expect(200);
  await agent.post(`/admin/consents/${firstBody.consents[0].id}/withdraw`).type('form').send({ _csrf: token }).expect(303);
  await request(app).get(`/media/${firstBody.photos[0].id}`).expect(404);
  // A stale review cannot overwrite another review. Private note/GPS never enters public HTML.
  await agent.post(`/admin/entries/${firstBody.id}/review`).type('form').send({ _csrf: token, version: 1, status: 'rejected' }).expect(409);
  const home = await request(app).get('/').expect(200); assert.doesNotMatch(home.text, /Private testing note/);
  const impact = await request(app).get('/impact-map').expect(200);
  assert.match(impact.text, new RegExp(`class="map-marker pillar-dot-[a-z-]+[^"]*" href="/initiatives/${examples[0].slug}"`), 'approved projects appear on the impact map');
  assert.doesNotMatch(impact.text, /Private testing note/);
  assert.doesNotMatch(impact.text, new RegExp(firstBody.photos[0].id), 'withdrawn-consent photos leave the impact page');
  assert.match(impact.text, /\/media\/[a-f0-9-]{36}/, 'consented photos still show');
  assert.match(home.text, /class="map-marker pillar-dot-(?![^"]*is-example)[^"]*"/, 'the home preview shows approved sites');
  assert.ok(await db('audit_events').where({ actor_id: user.id, action: 'consent.withdrawn' }).first());
});
test('bad metrics, future dates, missing guardian consent details, and malformed uploads are rejected', async () => {
  await assert.rejects(submitEntry(db, users.editor, entry({ peopleServed: -1 })), /people served/);
  await assert.rejects(submitEntry(db, users.editor, entry({ date: '2099-01-01' })), /date/);
  await assert.rejects(submitEntry(db, users.editor, entry({ consents: [{ id: crypto.randomUUID(), personName: 'Example child', guardianConsent: true, consentedAt: new Date().toISOString() }] })), /gave consent/);
  const { agent, token } = await login('editor');
  const assetId = crypto.randomUUID(), body = entry({ photos: [{ id: assetId, altText: 'An empty classroom', hasPeople: false }] });
  await agent.post('/api/field/entries').set('X-CSRF-Token', token).send(body).expect(201);
  await agent.put(`/api/field/entries/${body.id}/photos/${assetId}`).set('X-CSRF-Token', token).set('Content-Type', 'image/png').send(Buffer.from('not a photo')).expect(400);
});

test('CRM creates and edits contacts, preserves sender snapshots, and manages related people', async () => {
  const admin = await login(), input = contactInput({ email: 'MANUAL@example.test', owner_id: users.editor.id });
  const newForm = await admin.agent.get('/admin/contacts/new').expect(200);
  assert.match(newForm.text, /New contact/);
  const created = await admin.agent.post('/admin/contacts').type('form').send({ ...input, _csrf: admin.token }).expect(303);
  const id = created.headers.location.split('/').pop();
  let contact = await db('contacts').where({ id }).first();
  assert.equal(contact.email, 'manual@example.test');
  const duplicate = await admin.agent.post('/admin/contacts').type('form').send({ ...input, _csrf: admin.token }).expect(409);
  assert.match(duplicate.text, /already uses that email/);
  assert.match(duplicate.text, /value="CRM Test Person"/);
  await submitInquiryForTest({ email: contact.email });
  contact = await db('contacts').where({ id }).first();
  await admin.agent.post('/admin/contacts/'+id).type('form').send({ ...input, email: 'changed@example.test',
    display_name: 'Changed profile', version: contact.version, _csrf: admin.token }).expect(303);
  assert.equal((await db('inquiries').where({ contact_id: id }).first()).sender_name, 'Original Sender');
  assert.equal((await db('inquiries').where({ contact_id: id }).first()).sender_email, 'manual@example.test');
  const detail = await admin.agent.get('/admin/contacts/'+id).expect(200);
  assert.match(detail.text, /Original Sender/);
  contact = await db('contacts').where({ id }).first();
  await admin.agent.post('/admin/contacts/'+id+'/people').type('form').send({ display_name: '<script>Person</script>',
    email: 'EXTRA@example.test', phone: '', organization_role: 'Partner', version: contact.version, _csrf: admin.token }).expect(303);
  let person = await db('contact_people').where({ contact_id: id }).first();
  assert.equal(person.email, 'extra@example.test');
  assert.match((await admin.agent.get('/admin/contacts/'+id+'/people/'+person.id+'/edit')).text, /&lt;script&gt;Person/);
  contact = await db('contacts').where({ id }).first();
  await admin.agent.get('/admin/contacts/'+id+'/people/'+person.id+'/edit').expect(200);
  await admin.agent.post('/admin/contacts/'+id+'/people/'+person.id).type('form').send({ display_name: 'Updated Person',
    email: '', phone: '+677 555 0101', organization_role: 'Director', version: contact.version, _csrf: admin.token }).expect(303);
  person = await db('contact_people').where({ id: person.id }).first();
  assert.equal(person.display_name, 'Updated Person');
  assert.equal(person.email, null);
  contact = await db('contacts').where({ id }).first();
  await admin.agent.post('/admin/contacts/'+id+'/people/'+person.id+'/delete').type('form')
    .send({ version: contact.version, confirm: '', _csrf: admin.token }).expect(400);
  await admin.agent.post('/admin/contacts/'+id+'/people/'+person.id+'/delete').type('form')
    .send({ version: contact.version, confirm: 'remove', _csrf: admin.token }).expect(303);
  assert.equal((await db('contact_people').where({ contact_id: id })).length, 0);
  await db('staff_users').where({ id: users.editor.id }).update({ active: false });
  const editForm = await admin.agent.get('/admin/contacts/'+id+'/edit').expect(200);
  assert.match(editForm.text, /inactive; existing owner/);
  contact = await db('contacts').where({ id }).first();
  await admin.agent.post('/admin/contacts/'+id).type('form').send({ ...contactInput({ email: contact.email, owner_id: users.editor.id }), version: contact.version, _csrf: admin.token }).expect(303);
  assert.equal((await db('contacts').where({ id }).first()).owner_id, users.editor.id);
  const audits = await db('audit_events').where({ entity_type: 'contact', entity_id: id });
  assert.ok(audits.some(row => row.action === 'crm.created'));
  assert.ok(audits.some(row => row.action === 'crm.person-deleted'));
  assert.ok(audits.every(row => !JSON.stringify(row.detail).includes('example.test')));
});
async function submitInquiryForTest(extra) { return require('../src/services').submitInquiry(db, inquiryInput(extra)); }

test('CRM automation: My leads, Your leads on the Overview, quick assign, and recording a reply after a draft', async () => {
  const { agent: admin, token } = await login('admin');
  const lead = async (name, ownerId, daysAgo) => {
    const id = crypto.randomUUID();
    await db('contacts').insert({ id, email: `${name.toLowerCase().replace(/\W+/g, '.')}@example.test`, display_name: name, country: 'Fiji', type: 'donor', status: 'New', owner_id: ownerId });
    if (daysAgo !== null) await db('inquiries').insert({ id: crypto.randomUUID(), contact_id: id, inquiry_type: 'donor', message: 'Hello', source_page: '/contact', consented_at: db.fn.now(), created_at: db.raw(`now() - interval '${daysAgo} days'`) });
    return id;
  };
  const mine = await lead('Mine Waiting Long', users.admin.id, 12), theirs = await lead('Editor Owned Lead', users.editor.id, null);
  // My leads: only the signed-in person's leads.
  const list = (await admin.get('/admin/contacts?view=list&owner=me').expect(200)).text;
  assert.match(list, /Mine Waiting Long/); assert.doesNotMatch(list, /Editor Owned Lead/); assert.match(list, /aria-current="page"[^>]*>My leads<\/a>|>My leads<\/a>/);
  await admin.get('/admin/contacts?view=list&owner=nobody').expect(400);
  const board = (await admin.get('/admin/contacts?view=board').expect(200)).text;
  assert.match(board, /class="tag mine">Yours<\/span>/); assert.match(board, new RegExp(`action="/admin/contacts/${theirs}/owner"`));
  // Overview: Your leads, oldest waiting first, overdue flagged.
  let overview = (await admin.get('/admin').expect(200)).text;
  assert.match(overview, /Your leads/); assert.match(overview, /of your leads waiting for a reply/); assert.match(overview, /over 5 business days old/);
  assert.match(overview, new RegExp(`href="/admin/contacts/${mine}#message-drafts">Mine Waiting Long</a>`));
  // Quick assign from the lead page: version-checked, audited, and only for people who can assign.
  let contact = await db('contacts').where({ id: theirs }).first();
  await admin.post(`/admin/contacts/${theirs}/owner`).type('form').send({ _csrf: token, version: String(contact.version), owner_id: users.admin.id }).expect(303).expect('Location', `/admin/contacts/${theirs}`);
  assert.equal((await db('contacts').where({ id: theirs }).first()).owner_id, users.admin.id);
  assert.ok(await db('audit_events').where({ action: 'crm.assigned', entity_id: theirs }).first());
  const stale = await admin.post(`/admin/contacts/${theirs}/owner`).type('form').send({ _csrf: token, version: String(contact.version), owner_id: users.editor.id }).expect(409);
  assert.match(stale.text, /id="contact-error"/);
  contact = await db('contacts').where({ id: theirs }).first();
  await admin.post(`/admin/contacts/${theirs}/owner`).type('form').send({ _csrf: token, version: String(contact.version), owner_id: users.editor.id, return_to: 'board' }).expect(303).expect('Location', '/admin/contacts#crm-board');
  const page = (await admin.get(`/admin/contacts/${theirs}`).expect(200)).text;
  assert.match(page, /name="owner_id"/); assert.match(page, /Save owner/);
  const { agent: viewer, token: viewerToken } = await login('viewer');
  await viewer.post(`/admin/contacts/${theirs}/owner`).type('form').send({ _csrf: viewerToken, version: '9', owner_id: users.admin.id }).expect(403);
  // After opening a draft, "I sent it" records the reply and the lead stops waiting.
  const leadPage = (await admin.get(`/admin/contacts/${mine}`).expect(200)).text;
  const form = leadPage.match(/action="\/admin\/inquiries\/([0-9a-f-]{36})\/responded" class="draft-sent">/);
  if (form) {
    const v = (await db('contacts').where({ id: mine }).first()).version;
    await admin.post(`/admin/inquiries/${form[1]}/responded`).type('form').send({ _csrf: token, version: String(v) }).expect(303);
  } else {
    // Drafts are off in this database (no communication settings), so use the inquiry's own reply button.
    const inquiry = await db('inquiries').where({ contact_id: mine }).first(), v = (await db('contacts').where({ id: mine }).first()).version;
    await admin.post(`/admin/inquiries/${inquiry.id}/responded`).type('form').send({ _csrf: token, version: String(v) }).expect(303);
  }
  overview = (await admin.get('/admin').expect(200)).text;
  assert.doesNotMatch(overview, /Mine Waiting Long<\/a>/);
});

test('CRM stage saves are versioned, preserve ownership and enforce permissions and CSRF', async () => {
  const admin = await login(), editor = await login('editor'), viewer = await login('viewer');
  const contact = await crm.saveContact(db, users.admin, null, contactInput({ owner_id: users.editor.id }));
  await request(app).get('/api/crm/board').expect(401);
  await request(app).post('/api/crm/contacts/'+contact.id+'/stage').send({ status: 'Contacted', version: 1 }).expect(403);
  await viewer.agent.get('/admin/contacts/new').expect(403);
  await viewer.agent.post('/admin/contacts').type('form').send({ ...contactInput(), _csrf: viewer.token }).expect(403);
  await viewer.agent.post('/api/crm/contacts/'+contact.id+'/stage').set('X-CSRF-Token', viewer.token)
    .send({ status: 'Contacted', version: 1 }).expect(403);
  await admin.agent.post('/api/crm/contacts/'+contact.id+'/stage').send({ status: 'Contacted', version: 1 }).expect(403);
  await admin.agent.post('/api/crm/contacts/'+contact.id+'/stage').set('X-CSRF-Token', admin.token)
    .send({ status: 'Invented stage', version: 1 }).expect(400);
  const saves = await Promise.all([
    admin.agent.post('/api/crm/contacts/'+contact.id+'/stage').set('X-CSRF-Token', admin.token).send({ status: 'Contacted', version: 1 }),
    editor.agent.post('/api/crm/contacts/'+contact.id+'/stage').set('X-CSRF-Token', editor.token).send({ status: 'In conversation', version: 1 }),
  ]);
  assert.deepEqual(saves.map(result => result.status).sort(), [200, 409]);
  const saved = await db('contacts').where({ id: contact.id }).first();
  assert.equal(saved.version, 2); assert.equal(saved.owner_id, users.editor.id);
  assert.equal((await db('audit_events').where({ action: 'crm.stage-changed', entity_id: contact.id })).length, 1);
  await editor.agent.post('/admin/contacts/'+contact.id+'/stage').type('form')
    .send({ _csrf: editor.token, status: 'Partner/Donor', version: saved.version }).expect(303);
  await editor.agent.get('/admin/contacts/export').expect(403);
  await editor.agent.get('/admin/contacts/'+contact.id+'/delete').expect(403);
  const viewerBoard = await viewer.agent.get('/admin/contacts?view=board').expect(200);
  assert.doesNotMatch(viewerBoard.text, /class="crm-move-form"/);
  assert.match(viewerBoard.text, /draggable="false"/);
});

test('CRM archive and repeat inquiries retain history and owner, then reopen archived leads to New', async () => {
  const editor = await login('editor');
  await submitInquiryForTest({});
  let contact = await db('contacts').where({ email: 'repeat-crm@example.test' }).first();
  await db('contacts').where({ id: contact.id }).update({ status: 'Closed', owner_id: users.editor.id });
  await submitInquiryForTest({ message: 'Active repeat keeps the stage.' });
  contact = await db('contacts').where({ id: contact.id }).first();
  assert.equal(contact.status, 'Closed');
  await editor.agent.post('/admin/contacts/'+contact.id+'/notes').type('form')
    .send({ body: 'Retain this staff note.', version: contact.version, _csrf: editor.token }).expect(303);
  contact = await db('contacts').where({ id: contact.id }).first();
  await editor.agent.post('/admin/contacts/'+contact.id+'/archive').type('form')
    .send({ version: contact.version, _csrf: editor.token }).expect(303);
  let archived = await db('contacts').where({ id: contact.id }).first();
  assert.ok(archived.archived_at);
  const active = await editor.agent.get('/admin/contacts?view=board').expect(200);
  assert.doesNotMatch(active.text, new RegExp('data-contact-id="'+contact.id+'"'));
  const archiveBoard = await editor.agent.get('/admin/contacts?view=board&archive=archived').expect(200);
  assert.match(archiveBoard.text, new RegExp('data-contact-id="'+contact.id+'"'));
  assert.doesNotMatch(archiveBoard.text, /class="crm-move-form"/);
  await editor.agent.post('/api/crm/contacts/'+contact.id+'/stage').set('X-CSRF-Token', editor.token)
    .send({ version: archived.version, status: 'New' }).expect(409);
  await editor.agent.post('/admin/contacts/'+contact.id+'/restore').type('form')
    .send({ version: archived.version, _csrf: editor.token }).expect(303);
  contact = await db('contacts').where({ id: contact.id }).first();
  assert.equal(contact.status, 'Closed');
  await crm.setArchived(db, users.editor, contact.id, contact.version, true);
  archived = await db('contacts').where({ id: contact.id }).first();
  await submitInquiryForTest({ email: 'REPEAT-CRM@example.test', message: 'Reopen archived lead.' });
  const reopened = await db('contacts').where({ id: contact.id }).first();
  assert.equal(reopened.archived_at, null); assert.equal(reopened.archived_by, null);
  assert.equal(reopened.status, 'New'); assert.equal(reopened.owner_id, users.editor.id);
  assert.ok(reopened.version > archived.version);
  assert.equal((await db('inquiries').where({ contact_id: contact.id })).length, 3);
  assert.equal((await db('contact_notes').where({ contact_id: contact.id })).length, 1);
  assert.equal((await db('audit_events').where({ action: 'crm.reopened-by-inquiry', entity_id: contact.id })).length, 1);
});

test('CRM contact page shows problems inline and keeps a typed note', async () => {
  const { agent: admin, token } = await login('admin');
  const id = crypto.randomUUID();
  await db('contacts').insert({ id, email: 'inline.errors@example.test', display_name: 'Inline Errors', country: 'Fiji', type: 'donor', status: 'New' });
  const contact = await db('contacts').where({ id }).first();
  // A stale version (someone else changed the lead) shows on the contact page with the note still typed.
  const stale = await admin.post(`/admin/contacts/${id}/notes`).type('form').send({ _csrf: token, version: String(contact.version + 5), body: 'Called them back today' }).expect(409);
  assert.match(stale.text, /<p class="error" role="alert" id="contact-error">/); assert.match(stale.text, /<h1>Inline Errors<\/h1>/);
  assert.match(stale.text, />Called them back today<\/textarea>/);
  const archive = await admin.post(`/admin/contacts/${id}/archive`).type('form').send({ _csrf: token, version: String(contact.version + 5) }).expect(409);
  assert.match(archive.text, /id="contact-error"/); assert.equal((await db('contacts').where({ id }).first()).archived_at, null);
  // A correct note still saves and redirects.
  await admin.post(`/admin/contacts/${id}/notes`).type('form').send({ _csrf: token, version: String(contact.version), body: 'Called them back today' }).expect(303);
  assert.doesNotMatch((await admin.get(`/admin/contacts/${id}`).expect(200)).text, /id="contact-error"/);
});
test('CRM permanent deletion is confirmed, admin-only, transactional and leaves a minimal audit event', async () => {
  const admin = await login(), editor = await login('editor');
  await submitInquiryForTest({});
  let contact = await db('contacts').first();
  await crm.addNote(db, users.admin, contact.id, { body: 'Private note not copied into deletion audit.', version: contact.version });
  contact = await db('contacts').where({ id: contact.id }).first();
  await crm.savePerson(db, users.admin, contact.id, null, { display_name: 'Additional Person', email: 'extra@example.test', version: contact.version });
  contact = await db('contacts').where({ id: contact.id }).first();
  await admin.agent.post('/admin/contacts/'+contact.id+'/delete').type('form')
    .send({ version: contact.version, confirm_email: contact.email, _csrf: admin.token }).expect(409);
  await crm.setArchived(db, users.admin, contact.id, contact.version, true);
  contact = await db('contacts').where({ id: contact.id }).first();
  const confirmation = await admin.agent.get('/admin/contacts/'+contact.id+'/delete').expect(200);
  assert.match(confirmation.text, /1 inquiries/); assert.match(confirmation.text, /1 notes/); assert.match(confirmation.text, /1 related people/);
  await editor.agent.post('/admin/contacts/'+contact.id+'/delete').type('form')
    .send({ version: contact.version, confirm_email: contact.email, _csrf: editor.token }).expect(403);
  await admin.agent.post('/admin/contacts/'+contact.id+'/delete').type('form')
    .send({ version: contact.version, confirm_email: 'wrong@example.test', _csrf: admin.token }).expect(400);
  assert.equal((await db('contacts').where({ id: contact.id })).length, 1);
  await admin.agent.post('/admin/contacts/'+contact.id+'/delete').type('form')
    .send({ version: contact.version, confirm_email: contact.email, _csrf: admin.token }).expect(303);
  for (const table of ['contacts','inquiries','contact_notes','contact_people']) {
    assert.equal((await db(table).where(table==='contacts'?{ id: contact.id }:{ contact_id: contact.id })).length, 0);
  }
  assert.equal((await db('inquiry_pillars')).length, 0);
  const deleted = await db('audit_events').where({ action: 'crm.deleted', entity_id: contact.id }).first();
  assert.deepEqual(deleted.detail, { responses:0, notes: 1, people: 1, inquiries: 1 });
  await admin.agent.get('/admin/contacts/'+contact.id).expect(404);
});

test('legacy AI reply endpoints retain account, redaction and consent guards without showing the removed CRM composer', async () => {
  const sent = []; let reply = { subject: 'Thank you for reaching out', body: 'Dear [Name],\n\nThank you for your message about school supplies. A member of our team will follow up soon.\n\n[Your name]' };
  const { app: aiApp, sessionStore: aiSessions } = createApp({ config, db, external: offline(), editorAi: { structured: async args => { sent.push(args); return reply; } } });
  try {
    const contactId = crypto.randomUUID();
    await db('contacts').insert({ id: contactId, email: 'secret.person@example.test', display_name: 'Secret Person', country: 'Fiji', type: 'donor', status: 'New', phone: '+677 555 0199', organization: 'Hidden Org' });
    const inquiryId = crypto.randomUUID();
    await db('inquiries').insert({ id: inquiryId, contact_id: contactId, inquiry_type: 'donor', message: 'Can we fund school supplies? Email me at secret.person@example.test or call +677 555 0199. We are at -9.43120, 159.95540.', source_page: '/contact', consented_at: db.fn.now() });
    await db('inquiry_pillars').insert({ inquiry_id: inquiryId, pillar_id: 'education' });
    await db('inquiry_support_types').insert({ inquiry_id: inquiryId, support_type: 'funding' });
    const user = users.admin, agent = request.agent(aiApp);
    const page = await agent.get('/login').expect(200);
    await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email: user.email, password }).expect(302);
    const mfa = await agent.get('/login/mfa').expect(200);
    await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(user.email, user.secret).generate() }).expect(302);
    let contact = (await agent.get(`/admin/contacts/${contactId}`).expect(200)).text;
    const token = csrf(contact);
    assert.doesNotMatch(contact, /Connect your own AI account for this sign-in/);
    await agent.post('/admin/ai/reply-account').type('form').send({ _csrf: token, contact_id: contactId, provider: 'openai', key: 'sk-test-0123456789abcdefghijkl' }).expect(303);
    assert.equal(sent.length, 0, 'missing billing consent must not call the provider');
    await agent.post('/admin/ai/reply-account').type('form').send({ _csrf: token, contact_id: contactId, provider: 'openai', key: 'sk-test-0123456789abcdefghijkl', billing_consent: 'yes' }).expect(303);
    contact = (await agent.get(`/admin/contacts/${contactId}`).expect(200)).text;
    assert.doesNotMatch(contact, /sk-test-0123456789/);
    await agent.post(`/admin/contacts/${contactId}/ai-reply`).type('form').send({ _csrf: token, choice: 'openai:gpt-5.4-mini', source_consent: 'yes', summary: 'Secret Person from Hidden Org asks about school supplies. Email secret.person@example.test, phone +677 555 0199, location -9.43120, 159.95540.' }).expect(303);
    contact = (await agent.get(`/admin/contacts/${contactId}`).expect(200)).text;
    assert.doesNotMatch(contact, /value="Thank you for reaching out"/, 'removed composer is not rendered');
    assert.doesNotMatch((await agent.get(`/admin/contacts/${contactId}`).expect(200)).text, /value="Thank you for reaching out"/, 'shown once');
    // What left the server: the inquiry essentials only, with contact details and coordinates replaced.
    assert.equal(sent.length, 1); assert.equal(sent[0].key, 'sk-test-0123456789abcdefghijkl'); assert.equal(sent[0].provider, 'openai');
    const payload = JSON.stringify(sent[0].input);
    for (const secret of ['Secret Person', 'secret.person@example.test', '555 0199', 'Hidden Org', '159.95540']) assert.ok(!payload.includes(secret), secret);
    assert.match(payload, /\[email\]/); assert.match(payload, /\[phone\]/); assert.match(payload, /\[location\]/); assert.match(payload, /Education/);
    await agent.post(`/admin/contacts/${contactId}/ai-reply`).type('form').send({ _csrf: token, choice: 'openai:gpt-5.4-mini', summary: 'A school supplies question.' }).expect(303);
    assert.equal(sent.length, 1, 'missing source consent must not call the provider');
    // A draft that contains contact details is refused and shown as an error, not as a draft.
    reply = { subject: 'Hi', body: 'Write to me at someone@example.test' };
    await agent.post(`/admin/contacts/${contactId}/ai-reply`).type('form').send({ _csrf: token, choice: 'openai:gpt-5.4-mini', source_consent: 'yes', summary: 'Secret Person from Hidden Org asks about school supplies. Email secret.person@example.test, phone +677 555 0199, location -9.43120, 159.95540.' }).expect(303);
    contact = (await agent.get(`/admin/contacts/${contactId}`).expect(200)).text;
    assert.doesNotMatch(contact, /someone@example\.test/);
    assert.equal(await db('audit_events').where({ action: 'reply_ai.requested', entity_id: contactId }).count('* as n').first().then(r => Number(r.n)), 2);
    // A viewer cannot ask for drafts.
    const { agent: viewer, token: viewerToken } = await login('viewer');
    await viewer.post(`/admin/contacts/${contactId}/ai-reply`).type('form').send({ _csrf: viewerToken, choice: 'openai:gpt-5.4-mini' }).expect(403);
  } finally { await aiSessions.close(); }
});

test('CRM board and list paginate beyond 200 with accurate filters, escaped fragments and admin CSV', async () => {
  const admin = await login();
  const rows = Array.from({ length: 221 }, (_, i) => ({ id: crypto.randomUUID(), email: 'page-'+i+'@example.test',
    display_name: i===0?'100% _ <script>synthetic</script>':'Page Person '+i, country: 'Solomon Islands',
    type: 'business', status: 'New', owner_id: users.admin.id }));
  await db('contacts').insert(rows);
  const board = await admin.agent.get('/admin/contacts?view=board').expect(200);
  assert.match(board.text, /id="crm-total">221<\/strong> matching/);
  assert.equal((board.text.match(/class="crm-card"/g)||[]).length, 50);
  assert.match(board.text, /crm-load-more/);
  const seen = new Set();
  for (let page=1;page<=5;page++) {
    const batch = await admin.agent.get('/api/crm/contacts').query({ status: 'New', page }).expect(200);
    for (const match of batch.body.html.matchAll(/data-contact-id="([^"]+)"/g)) { assert.ok(!seen.has(match[1])); seen.add(match[1]); }
    assert.equal(batch.body.total, 221); assert.equal(batch.body.hasMore, page<5);
  }
  assert.equal(seen.size, 221);
  await admin.agent.get('/api/crm/board?status=Unknown').expect(400);
  await admin.agent.get('/api/crm/contacts?page=-1').expect(400);
  const filtered = await admin.agent.get('/api/crm/contacts').query({ q:'100% _', type:'business', owner:users.admin.id }).expect(200);
  assert.equal(filtered.body.total, 1);
  assert.match(filtered.body.html, /&lt;script&gt;/); assert.doesNotMatch(filtered.body.html, /<script>synthetic/);
  const list = await admin.agent.get('/admin/contacts?view=list&page=5').expect(200);
  assert.equal((list.text.match(/<tr><th scope="row"/g)||[]).length, 21);
  const empty = await admin.agent.get('/api/crm/contacts?owner=unassigned').expect(200); assert.equal(empty.body.total, 0);
  const exportCsv = await admin.agent.get('/admin/contacts/export').expect(200);
  assert.match(exportCsv.text, /archived_at/); assert.ok(exportCsv.text.includes('page-220@example.test'));
});

test('CRM table sorts by a column across pages, and clicking again reverses it', async () => {
  const { agent } = await login('admin');
  const add = (name, organization, status) => db('contacts').insert({ id: crypto.randomUUID(), display_name: name, organization, email: `${name.toLowerCase()}@example.test`, country: 'United States', type: 'donor', status });
  await add('Zed Sorttest', 'Alpha Org (sample)', 'Closed'); await add('Amy Sorttest', 'Zulu Org (sample)', 'New'); await add('Mia Sorttest', null, 'Contacted');
  const names = html => [...html.matchAll(/>(\w+) Sorttest</g)].map(m => m[1]);
  const az = (await agent.get('/admin/contacts?view=list&q=Sorttest&sort=name').expect(200)).text;
  assert.deepEqual(names(az), ['Amy', 'Mia', 'Zed']); assert.match(az, /aria-sort="ascending"/);
  assert.match(az, /href="[^"]*sort=name&amp;dir=desc[^"]*"/, 'clicking the active column reverses it');
  assert.deepEqual(names((await agent.get('/admin/contacts?view=list&q=Sorttest&sort=name&dir=desc').expect(200)).text), ['Zed', 'Mia', 'Amy']);
  assert.deepEqual(names((await agent.get('/admin/contacts?view=list&q=Sorttest&sort=organization').expect(200)).text), ['Zed', 'Amy', 'Mia'], 'blank organizations sort last');
  assert.deepEqual(names((await agent.get('/admin/contacts?view=list&q=Sorttest&sort=status').expect(200)).text), ['Amy', 'Mia', 'Zed'], 'status follows the pipeline order');
  assert.equal((await agent.get('/admin/contacts?view=list&q=Sorttest&sort=nonsense').expect(200)).status, 200, 'unknown sorts fall back');
});

test('CRM flags and filters inquiries with no reply after 5 business days', async () => {
  const crm = require('../src/crm');
  // Boundaries: Friday noon + 5 weekdays is the next Friday; weekends don't count.
  assert.equal(crm.businessDaysSince('2026-11-27T12:00:00Z', new Date('2026-12-03T12:00:00Z')), 4);
  assert.equal(crm.businessDaysSince('2026-11-27T12:00:00Z', new Date('2026-12-04T12:00:00Z')), 5);
  assert.equal(crm.businessDaysSince('2026-11-28T12:00:00Z', new Date('2026-11-30T11:00:00Z')), 0);
  const { agent: admin } = await login('admin');
  const add = async (name, days, replied) => {
    const id = crypto.randomUUID();
    await db('contacts').insert({ id, email: `${name.replace(" ", ".").toLowerCase()}@example.test`, display_name: name, country: 'Fiji', type: 'donor', status: 'New' });
    await db('inquiries').insert({ id: crypto.randomUUID(), contact_id: id, inquiry_type: 'donor', message: 'Hello', source_page: '/contact', consented_at: db.fn.now(), created_at: db.raw(`now() - interval '${days} days'`), staff_responded_at: replied ? db.fn.now() : null });
  };
  await add('Waiting Long', 12, false); await add('Waiting Short', 1, false); await add('Answered Long', 12, true);
  const list = (await admin.get('/admin/contacts?view=list').expect(200)).text;
  assert.match(list, /Waiting Long<\/a><span class="crm-tags">(?:<span class="tag[^"]*">[^<]*<\/span>)*<span class="tag overdue">No reply · \d+ business days<\/span>/);
  assert.doesNotMatch(list, /Waiting Short<\/a> <span class="tag overdue">/); assert.doesNotMatch(list, /Answered Long<\/a> <span class="tag overdue">/);
  const filtered = (await admin.get('/admin/contacts?view=list&reply=overdue').expect(200)).text;
  assert.match(filtered, /Waiting Long/); assert.doesNotMatch(filtered, /Waiting Short|Answered Long/);
  assert.match((await admin.get('/admin/contacts?view=board').expect(200)).text, /class="tag overdue">No reply/);
  await admin.get('/admin/contacts?view=list&reply=everything').expect(400);
  assert.match((await admin.get('/admin').expect(200)).text, /href="\/admin\/contacts\?view=list&amp;reply=overdue"/);
});

test('CRM migration preserves foundation data and generated SQL creates the complete schema', async () => {
  const schema = 'migration_'+crypto.randomBytes(6).toString('hex');
  await db.transaction(async tx => {
    await tx.raw('CREATE SCHEMA ??', [schema]); await tx.raw('SET LOCAL search_path TO ??', [schema]);
    await require('../db/migrations/202611300001_foundation').up(tx);
    const ownerId=crypto.randomUUID(), contactId=crypto.randomUUID();
    await tx('staff_users').insert({ id:ownerId, email:'legacy-owner@example.test', display_name:'Legacy owner', password_hash:'synthetic', role:'editor' });
    await tx('contacts').insert({ id:contactId, email:'legacy@example.test', display_name:'Legacy profile', country:'Solomon Islands', type:'business', status:'In conversation', owner_id:ownerId });
    await tx('inquiries').insert({ id:crypto.randomUUID(), contact_id:contactId, inquiry_type:'business', message:'Original inquiry', source_page:'/contact', consented_at:tx.fn.now() });
    await require('../db/migrations/202611300002_crm').up(tx);
    const migrated=await tx('contacts').where({ id:contactId }).first();
    assert.equal(migrated.status,'In conversation'); assert.equal(migrated.owner_id,ownerId); assert.equal(migrated.version,1); assert.equal(migrated.archived_at,null);
    const oldInquiry=await tx('inquiries').first(); assert.equal(oldInquiry.message,'Original inquiry');
    assert.equal(oldInquiry.sender_snapshot_source,'legacy_contact'); assert.equal(oldInquiry.sender_email,'legacy@example.test');
    await tx.raw('DROP SCHEMA ?? CASCADE',[schema]);
  });
  const exported = 'export_'+crypto.randomBytes(6).toString('hex');
  await db.transaction(async tx => {
    await tx.raw('CREATE SCHEMA ??',[exported]); await tx.raw('SET LOCAL search_path TO ??',[exported]);
    const sql=(await fs.readFile(path.join(__dirname,'../db/schema.sql'),'utf8')).replace(/^BEGIN;$/m,'').replace(/^COMMIT;$/m,'');
    await tx.raw(sql);
    await tx('contact_people').select('*'); await tx('contacts').select('version','archived_at'); await tx('inquiries').select('sender_name','sender_email');
    await tx.raw('DROP SCHEMA ?? CASCADE',[exported]);
  });
});

test('CRM inquiry matching is atomic with simultaneous archive reopen and confirmed deletion', async () => {
  const { submitInquiry } = require('../src/services');
  let contact = await crm.saveContact(db, users.admin, null, contactInput({ email:'race@example.test', owner_id:users.editor.id, status:'Closed' }));
  contact = await crm.setArchived(db, users.admin, contact.id, contact.version, true);
  await Promise.all([submitInquiry(db, inquiryInput({email:contact.email,message:'First simultaneous inquiry'})),
    submitInquiry(db, inquiryInput({email:contact.email,message:'Second simultaneous inquiry'}))]);
  let current = await db('contacts').where({ email:contact.email }).first();
  assert.equal((await db('contacts').where({ email:contact.email })).length,1);
  assert.equal((await db('inquiries').where({contact_id:current.id})).length,2);
  assert.equal(current.status,'New'); assert.equal(current.owner_id,users.editor.id); assert.equal(current.archived_at,null);
  current = await crm.setArchived(db, users.admin, current.id, current.version, true);
  const outcomes = await Promise.allSettled([
    crm.deleteContact(db, users.admin, current.id, {version:current.version,confirm_email:current.email}),
    submitInquiry(db, inquiryInput({email:current.email,message:'Inquiry racing a confirmed delete'})),
  ]);
  assert.equal(outcomes[1].status,'fulfilled');
  const survivor = await db('contacts').where({email:current.email}).first();
  assert.ok(survivor); assert.equal(survivor.status,'New'); assert.equal(survivor.archived_at,null);
  if(outcomes[0].status==='rejected'){
    assert.equal(outcomes[0].reason.status,409); assert.equal(survivor.id,current.id); assert.equal(survivor.owner_id,users.editor.id);
  } else assert.notEqual(survivor.id,current.id);
  assert.ok((await db('inquiries').where({contact_id:survivor.id})).some(row=>row.message==='Inquiry racing a confirmed delete'));
});

test('donor updates are drafted only from approved field data, link their sources and need approval', async () => {
  const { agent: admin, token } = await login('admin');
  const initiative = await db('initiatives').where({ pillar_id: 'education' }).first();
  const entry = (status, date, people) => ({ id: crypto.randomUUID(), initiative_id: initiative.id, recorded_by: users.admin.id, occurred_on: date, entry_type: 'people_served', people_served: people, location_unavailable_reason: 'Office', status, submission_hash: crypto.randomBytes(16).toString('hex') });
  const inPeriod = [entry('approved', '2026-10-05', 12), entry('approved', '2026-10-20', 8)];
  await db('field_entries').insert([...inPeriod, entry('pending', '2026-10-06', 99), entry('approved', '2026-09-30', 50)]);
  await (await login('viewer')).agent.get('/admin/updates').expect(403);
  const empty = await admin.post('/admin/updates').type('form').send({ _csrf: token, period_start: '2025-01-01', period_end: '2025-01-31', pillar: 'education' }).expect(400);
  assert.match(empty.text, /no approved field entries in that period/);
  const made = await admin.post('/admin/updates').type('form').send({ _csrf: token, period_start: '2026-10-01', period_end: '2026-10-31', pillar: 'education' }).expect(303);
  const id = made.headers.location.split('/').pop();
  const sources = await db('donor_update_sources').where({ donor_update_id: id }).pluck('field_entry_id');
  assert.deepEqual(sources.sort(), inPeriod.map(e => e.id).sort(), 'only approved entries inside the period');
  let page = (await admin.get(`/admin/updates/${id}`).expect(200)).text;
  assert.match(page, /served 20 people/); assert.match(page, /Draft: not approved yet/);
  for (const e of inPeriod) assert.match(page, new RegExp(`href="/admin/entries/${e.id}"`));
  // Approve, then editing sends it back to draft; a stale save keeps the typed text.
  await admin.post(`/admin/updates/${id}/approve`).type('form').send({ _csrf: token, version: '1' }).expect(303);
  assert.equal((await db('donor_updates').where({ id }).first()).status, 'approved');
  const stale = await admin.post(`/admin/updates/${id}`).type('form').send({ _csrf: token, version: '1', title: 'October', body: 'My edited text' }).expect(409);
  assert.match(stale.text, />My edited text<\/textarea>/);
  await admin.post(`/admin/updates/${id}`).type('form').send({ _csrf: token, version: '2', title: 'October', body: 'My edited text' }).expect(303);
  const edited = await db('donor_updates').where({ id }).first();
  assert.equal(edited.status, 'draft'); assert.equal(edited.approved_at, null); assert.equal(edited.body, 'My edited text');
  // A supporting entry that is no longer approved blocks approval.
  await db('field_entries').where({ id: inPeriod[0].id }).update({ status: 'rejected' });
  page = (await admin.get(`/admin/updates/${id}`).expect(200)).text; assert.match(page, /no longer approved/);
  await admin.post(`/admin/updates/${id}/approve`).type('form').send({ _csrf: token, version: '3' }).expect(409);
  assert.ok(await db('audit_events').where({ action: 'donor-update.approved', entity_id: id }).first());
});

test('university board: open problems, applications from the contact form, rubric scoring and funded milestones', async () => {
  const { agent: admin, token } = await login('admin');
  const initiative = await db('initiatives').first();
  const save = (title, board_status) => admin.post('/admin/university/opportunities').type('form').send({ _csrf: token, title, summary: 'Design a rainwater tank monitor.', skills: 'Engineering', initiative_id: initiative.id, board_status, deadline: '2099-01-01' }).expect(303);
  await save('Rainwater tank monitor', 'open'); await save('Hidden draft problem', 'draft');
  const board = (await request(app).get('/university-projects').expect(200)).text;
  assert.match(board, /Rainwater tank monitor/); assert.doesNotMatch(board, /Hidden draft problem/);
  const opp = await db('opportunity').where({ title: 'Rainwater tank monitor' }).first();
  assert.match(opp.opportunity_ref, /^OPP-\d{4}-\d{4}$/);
  // A university team applies through the contact form.
  const visitor = request.agent(app);
  const form = (await visitor.get(`/contact?type=university&support=student-projects&opportunity=${opp.id}`).expect(200)).text;
  assert.match(form, /Applying for the university project <strong>Rainwater tank monitor<\/strong>/);
  await visitor.post('/inquiries').type('form').send({ _csrf: csrf(form), email: 'team@uni.example.test', name: 'Capstone Team', type: 'university', country: 'United States', university_program: 'BYU Engineering', message: 'We would love to help.', consent: 'yes', pillars: ['basic-needs'], support_types: ['student-projects'], source_page: '/contact', opportunity: opp.id }).expect(303);
  const application = await db('application').where({ opportunity_key: opp.opportunity_key }).first();
  assert.equal(application.application_status, 'submitted'); assert.equal(application.applicant_consent, true);
  // Viewers can read but not score.
  const { agent: viewer, token: viewerToken } = await login('viewer');
  await viewer.get(`/admin/university/applications/${application.id}`).expect(200);
  await viewer.post(`/admin/university/applications/${application.id}/score`).type('form').send({ _csrf: viewerToken, score_fit: '5', score_feasibility: '5', score_impact: '5', score_team: '5' }).expect(403);
  // Deciding before scoring is refused on the page; scoring then accepting creates the project.
  const early = await admin.post(`/admin/university/applications/${application.id}/decision`).type('form').send({ _csrf: token, decision: 'accepted' }).expect(409);
  assert.match(early.text, /Score the application with the rubric before deciding/);
  await admin.post(`/admin/university/applications/${application.id}/score`).type('form').send({ _csrf: token, score_fit: '9', score_feasibility: '4', score_impact: '5', score_team: '3' }).expect(400);
  await admin.post(`/admin/university/applications/${application.id}/score`).type('form').send({ _csrf: token, score_fit: '5', score_feasibility: '4', score_impact: '5', score_team: '3', review_note: 'Strong fit' }).expect(303);
  assert.match((await admin.get('/admin/university?tab=applications').expect(200)).text, /4\.3 \/ 5 \(1 review\)/);
  const accepted = await admin.post(`/admin/university/applications/${application.id}/decision`).type('form').send({ _csrf: token, decision: 'accepted' }).expect(303);
  const projectId = accepted.headers.location.split('/').pop();
  await admin.post(`/admin/university/projects/${projectId}/milestones`).type('form').send({ _csrf: token, title: 'Prototype tested in Honiara', due: '2099-03-01', funding: '1500' }).expect(303);
  const milestone = await db('project_milestone').where({ id: (await db('project_milestone').first()).id }).first();
  assert.equal(Number(milestone.funding_cents), 150000); assert.equal(milestone.university_milestone_status, 'funded');
  await admin.post(`/admin/university/projects/${projectId}/milestones/${milestone.id}/done`).type('form').send({ _csrf: token }).expect(303);
  await admin.post(`/admin/university/projects/${projectId}/reports`).type('form').send({ _csrf: token, report: 'Week 4: sensors installed.', status: 'accepted' }).expect(303);
  const projects = (await admin.get('/admin/university?tab=projects').expect(200)).text;
  assert.match(projects, /1 of 1/); assert.match(projects, /\$1,500/);
  assert.match((await admin.get(`/admin/university/projects/${projectId}`).expect(200)).text, /Week 4: sensors installed\./);
  await admin.post(`/admin/university/applications/${application.id}/decision`).type('form').send({ _csrf: token, decision: 'declined' }).expect(409);
  await db('staff_users').where({ id: users.editor.id }).update({ permission_override: JSON.stringify({ 'crm.view': true, 'crm.edit': true }) });
  const restricted = await login('editor');
  assert.doesNotMatch((await restricted.agent.get('/admin/university?tab=applications').expect(200)).text, new RegExp(application.application_ref));
  await restricted.agent.get(`/admin/university/applications/${application.id}`).expect(404);
  await restricted.agent.get(`/admin/university/projects/${projectId}`).expect(404);
  await restricted.agent.post(`/admin/university/projects/${projectId}/milestones`).type('form').send({ _csrf: restricted.token, title: 'Not shared', funding: '5' }).expect(404);
  const linkedInquiry = await db('inquiries').where({ inquiry_key: application.inquiry_key }).first();
  await db('contacts').where({ id: linkedInquiry.contact_id }).update({ owner_id: users.editor.id });
  await restricted.agent.get(`/admin/university/applications/${application.id}`).expect(200);
  await restricted.agent.get(`/admin/university/projects/${projectId}`).expect(200);

});

test('a page section and a page photo that share a key can both be saved and published', async () => {
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
  const { agent: admin, token } = await login('admin');
  // Home opening text first, then the Home banner photo (both use the key home-hero).
  await admin.post('/admin/content/page/home-hero').type('form').send({ _csrf: token, version: '1', heading: 'Opportunity starts with neighbours.', lead: 'Shared key check.', publish_now: 'yes' }).expect(303);
  const png = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: { r: 200, g: 120, b: 40 } } }).png().toBuffer();
  const upload = await admin.post('/admin/content/photo/home-hero/upload?alt=Shared%20key%20banner&version=1&publish_now=yes').set('x-csrf-token', token).set('content-type', 'image/png').send(png).expect(200);
  assert.match(upload.body.redirect, /published=1/);
  const items = await db('content_items').where({ key: 'home-hero' }).orderBy('kind');
  assert.deepEqual(items.map(i => i.kind), ['page', 'photo']);
  assert.ok(items.every(i => i.published_revision_id));
  const home = (await request(app).get('/').expect(200)).text;
  assert.match(home, /Opportunity starts with neighbours\./); assert.match(home, /class="home-hero-photo" src="\/site-photo\//);
});

test('sponsorships: fixed published amounts, tamper-proof checkout, recorded designation and staff-edited prices', async () => {
  await db.raw('TRUNCATE donations, content_items, content_revisions CASCADE');
  const calls = [];
  const sessions = { cs_test_school: { id: 'cs_test_school', object: 'checkout.session', status: 'complete', payment_status: 'paid', mode: 'payment', amount_total: 15000, currency: 'usd', livemode: false, payment_intent: 'pi_1', metadata: { source: 'sponsorship', sponsor: 'school-year', designation: 'A year of school' }, customer_details: { email: 'sponsor@example.test', name: 'School Sponsor', address: { country: 'US' } } } };
  const fakeFetch = async (url, init) => {
    calls.push({ url, ...init });
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (init.method === 'POST') return json(200, { id: 'cs_test_school', url: 'https://checkout.stripe.com/c/pay/cs_test_school' });
    const id = url.split('/').pop();
    return sessions[id] ? json(200, sessions[id]) : json(404, { error: { type: 'invalid_request_error' } });
  };
  const live = createApp({ config, db, external: offline(), stripe: createStripe({ secretKey: 'sk_test_fake123', webhookSecret: 'whsec_x', fetch: fakeFetch }) });
  const visitor = request.agent(live.app);
  const page = (await visitor.get('/get-involved').expect(200)).text;
  // Get involved: the photo, then one donation form (focus cards, one-time or monthly) and no sponsorship list; sponsorships live on the focus pages.
  assert.doesNotMatch(page, /id="sponsor"/);
  assert.ok(page.indexOf('class="page-banner"') < page.indexOf('class="gi-give"'), 'photo, then the donation form');
  assert.equal((page.match(/<form class="give-card give-choose" id="give-form" method="post" action="\/donate"/g) || []).length, 1);
  assert.match(page, /Choose where it goes/); assert.match(page, /data-give-summary/);
  // Each focus card with a sponsorship price carries that cost, so choosing it fills in the amount (public/give.js).
  assert.match(page, /value="education" data-focus-name="Education" data-cost="150"/);
  assert.match(page, /value="basic-needs" data-focus-name="[^"]*" data-cost="1500"/, 'the cheapest water and shelter option');
  assert.doesNotMatch(page, /value="job-creation"[^>]*data-cost/, 'no price is set for job creation');
  assert.match(page, /\$1,500 · repairs for a family home <em>\(estimate\)<\/em>/);
  assert.match(page, /name="frequency" value="once" checked/); assert.match(page, /name="frequency" value="monthly"/); assert.match(page, /name="from" value="get-involved"/);
  for (const method of ['Visa', 'Mastercard', 'American Express', 'Discover', 'Apple Pay', 'Google Pay', 'Cash App Pay', 'Amazon Pay']) assert.ok(page.includes(`aria-label="${method}"`), method);
  assert.ok(page.includes('>Link</li>') && page.includes('>Bank account</li>'));
  assert.doesNotMatch(page, /PayPal/, 'Stripe Checkout does not offer PayPal to US accounts');
  assert.doesNotMatch(page, /class="gi-help-list"/);
  assert.doesNotMatch(page, /Or sponsor something specific, like a year of school/);
  assert.match((await visitor.get('/our-work/education').expect(200)).text, /Sponsor for \$150/);
  assert.match((await visitor.get('/').expect(200)).text, /href="\/our-work\/education">Or sponsor something specific/);
  const token = csrf(page);

  // The price comes from the server: an amount sent with the form is ignored, and unknown options are refused.
  await visitor.post('/donate').type('form').send({ _csrf: token, sponsor: 'school-year', amount: '1', other_amount: '1' }).expect(303).expect('location', 'https://checkout.stripe.com/c/pay/cs_test_school');
  const created = new URLSearchParams(calls.at(-1).body);
  assert.equal(created.get('mode'), 'payment');
  assert.equal(created.get('line_items[0][price_data][unit_amount]'), '15000');
  assert.equal(created.get('line_items[0][price_data][product_data][name]'), 'Sponsorship: A year of school (Solomon Rise & Care Association)');
  assert.equal(created.get('metadata[sponsor]'), 'school-year');
  assert.match(created.get("cancel_url"), /\/get-involved\?gift=sponsor-cancelled#give$/);
  await visitor.post('/donate').type('form').send({ _csrf: token, sponsor: 'a-new-car' }).expect(400);
  // A gift from the Get involved Give box returns there if the visitor cancels at Stripe.
  await visitor.post('/donate').type('form').send({ _csrf: token, amount: '100', frequency: 'once', from: 'get-involved' }).expect(303);
  const general = new URLSearchParams(calls.at(-1).body);
  assert.equal(general.get('line_items[0][price_data][unit_amount]'), '10000');
  assert.match(general.get('cancel_url'), /\/get-involved\?gift=cancelled#give$/); assert.equal(general.get('metadata[source]'), 'get-involved-give-box');
  assert.match((await visitor.get('/get-involved?gift=cancelled').expect(200)).text, /No gift was made\. You can choose an amount/);

  // The thank-you page and the CRM record what the gift sponsors.
  assert.match((await visitor.get('/donate/thank-you?session_id=cs_test_school').expect(200)).text, /sponsors <strong>a year of school<\/strong>/);
  const gift = await db('donations').where({ stripe_session_id: 'cs_test_school' }).first();
  assert.equal(gift.designation, 'A year of school'); assert.equal(gift.amount_cents, 15000);
  const note = await db('contact_notes').where({ contact_id: gift.contact_id }).first();
  assert.match(note.body, /to sponsor: A year of school/);
  const { agent: admin, token: adminToken } = await login('admin');
  assert.match((await admin.get('/admin/donations').expect(200)).text, /Sponsors: A year of school/);

  // Staff change a price in Site content; amounts must be whole dollars.
  const form = (await admin.get('/admin/content/page/sponsorships/edit').expect(200)).text;
  assert.match(form, /Option 1 amount \(US dollars\)/);
  const fields = { _csrf: adminToken, version: '1', option0_amount: 'about 150' };
  assert.match((await admin.post('/admin/content/page/sponsorships').type('form').send(fields).expect(400)).text, /whole dollars from 1 to 100,000/);
  await admin.post('/admin/content/page/sponsorships').type('form').send({ ...fields, option0_amount: '$180', note: '', publish_now: 'yes' }).expect(303);
  const after = (await request(live.app).get('/our-work/education').expect(200)).text;
  assert.match(after, /Sponsor for \$180/); assert.doesNotMatch(after, /Amounts are estimates to be confirmed/);
  const again = request.agent(live.app);
  const againToken = csrf((await again.get('/get-involved').expect(200)).text);
  await again.post('/donate').type('form').send({ _csrf: againToken, sponsor: 'school-year' }).expect(303);
  assert.equal(new URLSearchParams(calls.at(-1).body).get('line_items[0][price_data][unit_amount]'), '18000');
});

test('Accountability links the founders’ foundation IRS filings with honest, staff-editable wording', async () => {
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');
  const page = (await request(app).get('/accountability').expect(200)).text;
  assert.match(page, /Orchard Charities \(IRS Form 990-PF\)/);
  assert.match(page, /They are not SRCA’s own accounts/);
  for (const id of ['202523219349108607', '202412139349100231', '202303139349101890']) assert.match(page, new RegExp(`href="https://projects\\.propublica\\.org/nonprofits/organizations/871167341/${id}/full"`));
  const { agent: admin, token } = await login('admin');
  await admin.post('/admin/content/page/accountability-foundation').type('form').send({ _csrf: token, version: '1', title: 'Founders’ foundation filings', text: 'Public returns for the Lindleys’ foundation.', publish_now: 'yes' }).expect(303);
  assert.match((await request(app).get('/accountability').expect(200)).text, /Public returns for the Lindleys’ foundation\./);
});

test('password reset: admin-issued one-time link, new password, sessions ended, optional authenticator reset', async () => {
  const secret = newMfaSecret(), email = `reset-${crypto.randomUUID()}@example.test`, id = crypto.randomUUID();
  await db('staff_users').insert({ id, email, display_name: 'Reset Tester', role: 'editor', password_hash: await hashPassword(password), mfa_secret: encrypt(secret, config.encryptionKey) });
  const signIn = async (pass, code) => {
    const agent = request.agent(app);
    const page = await agent.get('/login').expect(200);
    const res = await agent.post('/login').type('form').send({ _csrf: csrf(page.text), email, password: pass });
    if (res.status !== 302) return null;
    const mfa = await agent.get('/login/mfa').expect(200);
    if (code) await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: code }).expect(302);
    return { agent, mfa: mfa.text };
  };
  const before = await signIn(password, totp(email, secret).generate());
  await before.agent.get('/admin').expect(200);
  assert.match((await request(app).get('/login').expect(200)).text, /Ask an SRCA administrator for a private password reset link/);

  // Only admins create links; never for themselves.
  const { agent: editor, token: editorToken } = await login('editor');
  await editor.post(`/admin/staff/${id}/password-reset`).type('form').send({ _csrf: editorToken }).expect(403);
  const { agent: admin, token, user: adminUser } = await login('admin');
  assert.match((await admin.post(`/admin/staff/${adminUser.id}/password-reset`).type('form').send({ _csrf: token }).expect(400)).text, /Ask another administrator/);
  const first = (await admin.post(`/admin/staff/${id}/password-reset`).type('form').send({ _csrf: token }).expect(200)).text;
  const firstLink = first.match(/id="staff-reset-link" value="[^"]*#([A-Za-z0-9_-]{43})"/)[1];
  const created = (await admin.post(`/admin/staff/${id}/password-reset`).type('form').send({ _csrf: token, reset_mfa: 'yes' }).expect(200)).text;
  assert.match(created, /Password reset link for Reset Tester/); assert.match(created, /authenticator will also be reset/);
  const link = created.match(/id="staff-reset-link" value="[^"]*\/staff\/reset#([A-Za-z0-9_-]{43})"/)[1];
  const stored = await db('staff_password_resets').where({ staff_id: id }).orderBy('created_at');
  assert.equal(stored.length, 2); assert.ok(stored[0].revoked_at, 'the earlier link is revoked');
  assert.ok(stored.every(r => r.token_hash !== link && r.token_hash.length === 64), 'only a hash is stored');

  // The person opens the link without signing in.
  const person = request.agent(app);
  const open = await person.get('/staff/reset').expect(200);
  assert.equal(open.headers['referrer-policy'], 'no-referrer');
  await person.post('/staff/reset/open').type('form').send({ _csrf: csrf(open.text), token: firstLink }).expect(400);
  const form = (await person.post('/staff/reset/open').type('form').send({ _csrf: csrf(open.text), token: link }).expect(200)).text;
  assert.match(form, /New password for Reset Tester/);
  assert.match((await person.post('/staff/reset').type('form').send({ _csrf: csrf(form), token: link, password: 'short', confirm_password: 'short' }).expect(400)).text, /between 12 and 200/);
  assert.match((await person.post('/staff/reset').type('form').send({ _csrf: csrf(form), token: link, password: 'a new long password 1', confirm_password: 'different long pass 2' }).expect(400)).text, /must match/);
  await person.post('/staff/reset').type('form').send({ _csrf: csrf(form), token: link, password: 'a new long password 1', confirm_password: 'a new long password 1' }).expect(303).expect('location', '/login/mfa');
  // Authenticator reset: the next step is enrolling a new one, not a code from the old one.
  assert.match((await person.get('/login/mfa').expect(200)).text, /Set up your authenticator/);

  const after = await db('staff_users').where({ id }).first();
  assert.equal(after.mfa_secret, null); assert.equal(after.auth_version, 2);
  await before.agent.get('/admin').expect(302); // signed out everywhere
  assert.equal(await signIn(password), null, 'old password no longer works');
  assert.ok(await signIn('a new long password 1'), 'new password works');
  const reopen = request.agent(app); const page = await reopen.get('/staff/reset').expect(200);
  await reopen.post('/staff/reset/open').type('form').send({ _csrf: csrf(page.text), token: link }).expect(400); // used once
  const actions = (await db('audit_events').where({ entity_id: id }).select('action')).map(r => r.action);
  assert.ok(actions.includes('staff.password_reset_created') && actions.includes('staff.password_reset_completed'));
});

test('self-service password reset: email + authenticator code, new password, signed in, other sessions ended', async () => {
  const secret = newMfaSecret(), email = `self-${crypto.randomUUID()}@example.test`, id = crypto.randomUUID();
  await db('staff_users').insert({ id, email, display_name: 'Self Reset', role: 'editor', password_hash: await hashPassword(password), mfa_secret: encrypt(secret, config.encryptionKey) });
  // An existing signed-in session on another device.
  const other = request.agent(app);
  const otherToken = csrf((await other.get('/login').expect(200)).text);
  await other.post('/login').type('form').send({ _csrf: otherToken, email, password }).expect(302);
  const otherMfa = await other.get('/login/mfa').expect(200);
  const firstCode = totp(email, secret).generate();
  await other.post('/login/mfa').type('form').send({ _csrf: csrf(otherMfa.text), token: firstCode }).expect(302);
  await other.get('/admin').expect(200);

  const login = (await request(app).get('/login').expect(200)).text;
  assert.match(login, /href="\/login\/forgot"/);
  const person = request.agent(app);
  const page = (await person.get('/login/forgot').expect(200)).text;
  const token = csrf(page);
  // Unknown email, wrong code and a code already used all get the same answer.
  const same = /don’t match an account we can reset/;
  assert.match((await person.post('/login/forgot').type('form').send({ _csrf: token, email: 'nobody@example.test', code: '123456' }).expect(400)).text, same);
  const wrong = String((Number(totp(email, secret).generate()) + 1) % 1000000).padStart(6, '0');
  assert.match((await person.post('/login/forgot').type('form').send({ _csrf: token, email, code: wrong }).expect(400)).text, same);
  assert.equal((await db('staff_users').where({ id }).first()).recovery_failed_attempts, 1, 'wrong codes count toward the independent recovery lock');
  assert.match((await person.post('/login/forgot').type('form').send({ _csrf: token, email, code: firstCode }).expect(400)).text, same, 'a used code is refused');
  await person.get('/login/forgot/new').expect(302).expect('location', '/login/forgot');

  // A fresh code (the next 30-second step) works.
  const next = totp(email, secret).generate({ timestamp: Date.now() + 30000 });
  await person.post('/login/forgot').type('form').send({ _csrf: token, email: email.toUpperCase(), code: next }).expect(303).expect('location', '/login/forgot/new');
  const choose = (await person.get('/login/forgot/new').expect(200)).text;
  assert.match(choose, /Choose a new password/); assert.match(choose, /Self Reset/);
  const t2 = csrf(choose);
  assert.match((await person.post('/login/forgot/new').type('form').send({ _csrf: t2, password: 'short', confirm_password: 'short' }).expect(400)).text, /between 12 and 200/);
  assert.match((await person.post('/login/forgot/new').type('form').send({ _csrf: t2, password: 'a brand new password 7', confirm_password: 'something else entirely' }).expect(400)).text, /must match/);
  await person.post('/login/forgot/new').type('form').send({ _csrf: t2, password: 'a brand new password 7', confirm_password: 'a brand new password 7' }).expect(303).expect('location', '/admin');
  await person.get('/admin').expect(200); // signed in
  await other.get('/admin').expect(302); // the other device is signed out
  const after = await db('staff_users').where({ id }).first();
  assert.equal(after.failed_attempts, 0); assert.equal(after.auth_version, 2); assert.ok(after.mfa_secret, 'the authenticator stays enrolled');
  const fresh = request.agent(app);
  const t3 = csrf((await fresh.get('/login').expect(200)).text);
  await fresh.post('/login').type('form').send({ _csrf: t3, email, password }).expect(401);
  await fresh.post('/login').type('form').send({ _csrf: t3, email, password: 'a brand new password 7' }).expect(302).expect('location', '/login/mfa');
  const actions = (await db('audit_events').where({ entity_id: id }).select('action')).map(r => r.action);
  assert.ok(actions.includes('staff.password_reset_verified') && actions.includes('staff.password_reset_self'));
  // Accounts that never enrolled an authenticator can't self-reset.
  const noMfa = `nomfa-${crypto.randomUUID()}@example.test`;
  await db('staff_users').insert({ id: crypto.randomUUID(), email: noMfa, display_name: 'No MFA', role: 'viewer', password_hash: await hashPassword(password) });
  const lone = request.agent(app); const t4 = csrf((await lone.get('/login/forgot').expect(200)).text);
  assert.match((await lone.post('/login/forgot').type('form').send({ _csrf: t4, email: noMfa, code: '000000' }).expect(400)).text, same);
});

test('staff Overview shows what needs attention and the last 30 days, within each person’s permissions', async () => {
  const { businessDaysSince } = require('../src/dashboard');
  // Friday noon to the next Friday noon is 5 business days; a weekend adds none.
  assert.equal(businessDaysSince('2026-11-27T12:00:00Z', new Date('2026-12-04T12:00:00Z')), 5);
  assert.equal(businessDaysSince('2026-11-27T12:00:00Z', new Date('2026-11-30T12:00:00Z')), 1);
  // One inquiry answered, one waiting two days, one waiting well over 5 business days.
  const contact = { id: crypto.randomUUID(), email: `dash-${crypto.randomUUID()}@example.test`, display_name: 'Dashboard Donor', country: 'US', type: 'donor', status: 'New' };
  await db('contacts').insert(contact);
  const inquiry = (days, answered) => ({ id: crypto.randomUUID(), contact_id: contact.id, inquiry_type: 'donor', message: 'Hello', source_page: '/contact', consented_at: db.fn.now(),
    created_at: db.raw(`now() - interval '${days} days'`), staff_responded_at: answered ? db.fn.now() : null });
  await db('inquiries').insert([inquiry(1, true), inquiry(2, false), inquiry(20, false)]);
  const { agent: admin } = await login('admin');
  const page = (await admin.get('/admin').expect(200)).text;
  assert.match(page, /Needs attention/); assert.match(page, /Last 30 days/);
  const unanswered = await db('inquiries').whereNull('staff_responded_at').count('* as n').first();
  assert.match(page, new RegExp(`<span class="dash-number">${unanswered.n}</span><span class="dash-label">inquiries waiting for a reply</span>`));
  assert.match(page, /is-urgent" href="\/admin\/contacts\?view=list&amp;reply=overdue"/);
  assert.match(page, /over 5 business days old/);
  assert.doesNotMatch(page, /conditions-heading|Record a field visit|class="card-grid"/);
  assert.match(page, /field entries to review/); assert.match(page, /sync conflicts to resolve/); assert.match(page, /site edits waiting for review/);
  // A field worker sees only field figures, not CRM, pitches, gifts or content.
  const fieldWorker = { id: crypto.randomUUID(), email: `fw-${crypto.randomUUID()}@example.test`, display_name: 'Field Worker', role: 'field-worker', password_hash: await hashPassword(password), mfa_secret: encrypt(users.admin.secret, config.encryptionKey) };
  await db('staff_users').insert(fieldWorker);
  const agent = request.agent(app); const loginPage = await agent.get('/login');
  await agent.post('/login').type('form').send({ _csrf: csrf(loginPage.text), email: fieldWorker.email, password }).expect(302);
  const mfa = await agent.get('/login/mfa');
  await agent.post('/login/mfa').type('form').send({ _csrf: csrf(mfa.text), token: totp(fieldWorker.email, users.admin.secret).generate() }).expect(302);
  const limited = (await agent.get('/admin').expect(200)).text;
  assert.match(limited, /of your entries awaiting review/); assert.doesNotMatch(limited, /field entries to review/);
  assert.doesNotMatch(limited, /inquiries waiting|new business pitches|given online|site edits waiting|new contacts/);
});

test('text responses are compressed for clients that accept it, and served plain otherwise', async () => {
  const zlib = require('node:zlib');
  const { encodingFor } = require('../src/compression');
  assert.equal(encodingFor({ headers: { 'accept-encoding': 'gzip, deflate, br' } }), 'br');
  assert.equal(encodingFor({ headers: { 'accept-encoding': 'gzip' } }), 'gzip');
  assert.equal(encodingFor({ headers: { 'accept-encoding': 'br;q=0, gzip' } }), 'gzip');
  assert.equal(encodingFor({ headers: {} }), null);
  // Read raw bytes without superagent's own decompression.
  const raw = (url, encoding, extra = {}) => new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      require('node:http').get({ port: server.address().port, path: url, headers: { ...(encoding ? { 'Accept-Encoding': encoding } : {}), ...extra } }, res => {
        const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { server.close(); resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }); });
      }).on('error', error => { server.close(); reject(error); });
    });
  });
  const css = await fs.readFile(path.join(__dirname, '../public/site.css'));
  const br = await raw('/assets/site.css?v=test', 'br, gzip');
  assert.equal(br.status, 200); assert.equal(br.headers['content-encoding'], 'br'); assert.match(br.headers.vary, /Accept-Encoding/i);
  assert.match(br.headers['content-type'], /text\/css/);
  assert.ok(br.body.length < css.length / 3, 'stylesheet shrinks to under a third');
  assert.deepEqual(zlib.brotliDecompressSync(br.body), css);
  const gz = await raw('/assets/site.css', 'gzip');
  assert.equal(gz.headers['content-encoding'], 'gzip'); assert.deepEqual(zlib.gunzipSync(gz.body), css);
  const notModified = await raw('/assets/site.css', 'br', { 'If-None-Match': br.headers.etag });
  assert.equal(notModified.status, 304);
  const plain = await raw('/assets/site.css');
  assert.equal(plain.headers['content-encoding'], undefined); assert.deepEqual(plain.body, css);
  // Images are untouched; a path outside public/ is never served.
  assert.equal((await raw('/assets/images/logo-mark.webp', 'br')).headers['content-encoding'], undefined);
  assert.equal((await raw('/assets/%2e%2e/server.js', 'br')).status, 404);
  // Pages and JSON are compressed on the fly.
  const home = await raw('/', 'br');
  assert.equal(home.headers['content-encoding'], 'br'); assert.match(zlib.brotliDecompressSync(home.body).toString(), /<title>/);
  const health = await raw('/healthz', 'gzip');
  assert.equal(health.headers['content-encoding'], undefined, 'tiny responses stay plain');
  assert.match((await request(app).get('/').expect(200)).text, /<title>/, 'normal clients still read pages');
});

 test('shared staff links, grouped public views and private review location presentation',async()=>{
  const admin=await login('admin');
  const home=(await admin.agent.get('/').expect(200)).text;
  const menu=home.match(/<nav aria-label="Staff navigation">([\s\S]*?)<\/nav>/)[1];
  assert.match(menu,/Donors &amp; Partners|Donors & Partners/);assert.match(menu,/href="\/admin\/review"/);assert.doesNotMatch(menu,/href="\/admin\/(roles|donors|staff|communications|conflicts)"/);
  for(const [url,heading] of [['/our-work?view=businesses','Businesses'],['/impact-map?view=accountability','Trust grows'],['/about?view=stories','Stories']])assert.match((await request(app).get(url).expect(200)).text,new RegExp(heading));
  for(const url of ['/businesses','/accountability','/stories'])await request(app).get(url).expect(200);
  const body=entry();await submitEntry(db,users.admin,body);
  const review=(await admin.agent.get('/admin/entries/'+body.id).expect(200)).text;
  assert.match(review,/class="review-map"/);assert.doesNotMatch(review,/<dt>(Latitude|Longitude)<\/dt>/);
  const limited=await login('viewer');const staff=(await limited.agent.get('/').expect(200)).text.match(/<nav aria-label="Staff navigation">([\s\S]*?)<\/nav>/)[1];assert.doesNotMatch(staff,/href="\/admin\/team"/);
});

const automated=require('../src/customer-messages');
async function autoFixture(){await db('communication_settings').insert({id:1}).onConflict('id').ignore();await db('message_templates').delete();await require('../db/migrations/202612010005_communications').seedTemplates(db);}
const autoInput=(extra={})=>({version:1,from_name:'SRCA',from_email:'hello@example.test',reply_to:'team@example.test',email_daily_limit:100,sms_daily_limit:10,on_inquiry:'yes',on_donation:'yes',...extra});
test('four main role choices preserve existing roles and assignments, with collapsed custom roles',async()=>{
 const {agent}=await login('admin');const before=await db('staff_users').select('id','role','permission_override','auth_version').orderBy('id');
 const html=(await agent.get('/admin/team').expect(200)).text;
 assert.match(html,/core-role-grid/);assert.match(html,/<details class="compact-panel" id="custom-roles">/);
 const groups=require('../src/roles').grouped(await require('../src/roles').list(db));assert.deepEqual(groups.core.map(x=>x.slug),['admin','manager','relationship-staff','field-worker']);assert.ok(groups.other.some(x=>x.slug==='editor'));assert.ok(groups.other.some(x=>x.slug==='viewer'));
 assert.deepEqual(await db('staff_users').select('id','role','permission_override','auth_version').orderBy('id'),before);
 assert.deepEqual((await db('staff_roles').where({slug:'admin'}).first()).permissions,{});assert.equal((await db('staff_users').where({role:'manager'})).length,0);
});
test('automatic email replies require setup, retain sender snapshots and deduplicate provider retries',async()=>{
 await autoFixture(); const {agent,token}=await login('admin');const editor=await login('editor');
 await editor.agent.post('/admin/customer-messages/settings').type('form').send({_csrf:editor.token,...autoInput()}).expect(403);
 await agent.post('/admin/customer-messages/settings').type('form').send(autoInput()).expect(403);
 await agent.post('/admin/customer-messages/settings').type('form').send({_csrf:token,...autoInput({email_enabled:'yes'})}).expect(400);
 await submitInquiry(db,inquiryInput({email:'before-auto@example.test'}));assert.equal((await db('customer_message_outbox')).length,0);
 await automated.saveSettings(db,users.admin,autoInput({email_enabled:'yes',email_sender_verified:'yes',resend_key:'re_'+ 'a'.repeat(32)}),config);
 const result=await submitInquiry(db,inquiryInput({email:'after-auto@example.test',message:'Private inquiry details must not be copied into a reply'}));
 const i=await db('inquiries').where({id:result.id}).first();await automated.enqueue(db,'inquiry',result.id,i.contact_id);assert.equal((await db('customer_message_outbox')).length,1);
 await db('contacts').where({id:i.contact_id}).update({display_name:'Edited display name',email:'changed-profile@example.test'});
 const calls=[];const first=async(url,request)=>{calls.push({url,...request});return {ok:false,status:503,json:async()=>({})};};
 await automated.deliverOne(db,config,first);const initial=await db('customer_message_outbox').first();assert.equal(initial.status,'pending');assert.ok(initial.payload_encrypted);assert.doesNotMatch(initial.payload_encrypted,/after-auto|Original Sender/);
 await db('message_templates').where({type:'business'}).update({email_body:'A later edit must not change the frozen retry.'});await db('customer_message_outbox').update({next_attempt_at:new Date(0)});
 await automated.deliverOne(db,config,async(url,request)=>{calls.push({url,...request});return {ok:true,status:200,json:async()=>({id:'synthetic-provider-id'})};});
 assert.equal(calls[0].body,calls[1].body);assert.equal(calls[0].headers['Idempotency-Key'],calls[1].headers['Idempotency-Key']);const payload=JSON.parse(calls[1].body);assert.deepEqual(payload.to,['after-auto@example.test']);assert.match(payload.text,/Original Sender/);assert.doesNotMatch(payload.text,/Private inquiry details|Edited display name/);
 assert.equal((await db('customer_message_outbox').first()).status,'accepted');assert.equal((await db('inquiries').where({id:result.id}).first()).staff_responded_at,null);
 const html=(await agent.get('/admin/contacts?view=board').expect(200)).text;assert.match(html,/Automatic messages/);assert.doesNotMatch(html,new RegExp('re_'+'a'.repeat(32)));
 const settings=await automated.page(db,users.admin);assert.equal(settings.emailReady,true);assert.equal(settings.resend_key_encrypted,undefined);
});
test('automatic message preferences enforce lead scope, consent, caps and live-only donation events',async()=>{
 await autoFixture(); const {agent,token}=await login('admin');await automated.saveSettings(db,users.admin,autoInput({email_enabled:'yes',email_sender_verified:'yes',resend_key:'re_'+ 'b'.repeat(32),email_daily_limit:1}),config);
 const first=await submitInquiry(db,inquiryInput({email:'cap-one@example.test'}));await automated.deliverOne(db,config,async()=>({ok:true,status:200,json:async()=>({id:'one'})}));
 const second=await submitInquiry(db,inquiryInput({email:'cap-two@example.test'}));let called=false;await automated.deliverOne(db,config,async()=>{called=true;});assert.equal(called,false);
 const secondInquiry=await db('inquiries').where({id:second.id}).first();const c=await db('contacts').where({id:secondInquiry.contact_id}).first();await agent.post('/admin/contacts/'+c.id+'/automatic-messages').type('form').send({_csrf:token,version:c.version,auto_sms_enabled:'yes'}).expect(303);assert.equal((await db('customer_message_outbox').where({entity_id:second.id}).first()).status,'skipped');
 const editor=await login('editor');await db('staff_users').where({id:users.editor.id}).update({permission_override:JSON.stringify({'crm.view':true,'crm.contact':true})});await editor.agent.post('/admin/contacts/'+c.id+'/automatic-messages').type('form').send({_csrf:editor.token,version:c.version+1,auto_email_enabled:'yes'}).expect(404);
 const session={id:'cs_test_AutoSandbox',status:'complete',payment_status:'paid',mode:'payment',amount_total:5000,currency:'usd',livemode:false,customer_details:{name:'Synthetic donor',email:'sandbox-auto@example.test'}};const gift=await require('../src/donations').recordDonation(db,session);await require('../src/donations').recordDonation(db,session);assert.equal((await db('customer_message_outbox').where({entity_id:gift.id})).length,1);
 await db('customer_message_outbox').where({entity_id:gift.id}).update({next_attempt_at:new Date(0)});await automated.deliverOne(db,config,async()=>{throw Error('Sandbox must never send');});assert.equal((await db('customer_message_outbox').where({entity_id:gift.id}).first()).status,'skipped');
 await db('customer_message_settings').where({id:1}).update({email_daily_limit:10});const live=await require('../src/donations').recordDonation(db,{...session,id:'cs_live_AutoSynthetic',livemode:true});await require('../src/donations').recordDonation(db,{...session,id:'cs_live_AutoSynthetic',livemode:true});assert.equal((await db('customer_message_outbox').where({entity_id:live.id})).length,1);await automated.deliverOne(db,config,async(url,request)=>{assert.match(JSON.parse(request.body).text,/Thank you for your gift/);return {ok:true,status:200,json:async()=>({id:'live-fixture-only'})};});assert.equal((await db('customer_message_outbox').where({entity_id:live.id}).first()).status,'accepted');
});
test('Twilio automatic texts require phone consent and signed STOP/START/status callbacks; uncertain sends do not retry',async()=>{
 await autoFixture(); await automated.saveSettings(db,users.admin,autoInput({sms_enabled:'yes',twilio_account_sid:'AC'+'1'.repeat(32),twilio_service_sid:'MG'+'2'.repeat(32),twilio_auth_token:'3'.repeat(32),sms_optout_ready:'yes'}),config);
 const a=await submitInquiry(db,inquiryInput({email:'no-sms-consent@example.test',phone:'+15555550100'}));let calls=0;await automated.deliverOne(db,config,async()=>{calls++;});assert.equal(calls,0);assert.equal((await db('customer_message_outbox').where({entity_id:a.id}).first()).status,'skipped');
 const b=await submitInquiry(db,inquiryInput({email:'sms-consent@example.test',phone:'+15555550101',sms_opt_in:'yes'}));
 await automated.deliverOne(db,config,async(url,request)=>{calls++;const body=new URLSearchParams(request.body);assert.equal(body.get('To'),'+15555550101');assert.match(body.get('Body'),/Reply STOP/);return {ok:true,status:201,json:async()=>({sid:'SM'+'4'.repeat(32)})};});assert.equal(calls,1);
 const sign=(route,body)=>crypto.createHmac('sha1','3'.repeat(32)).update(config.origin+route+Object.keys(body).sort().map(k=>k+body[k]).join('')).digest('base64');
 const status={AccountSid:'AC'+'1'.repeat(32),MessageSid:'SM'+'4'.repeat(32),MessageStatus:'delivered'};await request(app).post('/messages/twilio/status').type('form').send(status).expect(403);await request(app).post('/messages/twilio/status').set('x-twilio-signature',sign('/messages/twilio/status',status)).type('form').send(status).expect(200);assert.equal((await db('customer_message_outbox').where({entity_id:b.id}).first()).status,'delivered');
 const stop={MessageSid:'SM'+'5'.repeat(32),AccountSid:'AC'+'1'.repeat(32),From:'+15555550101',Body:'STOP',OptOutType:'STOP'};await request(app).post('/messages/twilio/inbound').set('x-twilio-signature',sign('/messages/twilio/inbound',stop)).type('form').send(stop).expect(200);
 const again=await submitInquiry(db,inquiryInput({email:'sms-consent@example.test',phone:'+15555550101',sms_opt_in:'yes'}));await automated.deliverOne(db,config,async()=>{throw Error('Opted-out phone must not send');});assert.equal((await db('customer_message_outbox').where({entity_id:again.id}).first()).status,'skipped');
 const start={...stop,MessageSid:'SM'+'6'.repeat(32),Body:'START',OptOutType:'START'};await request(app).post('/messages/twilio/inbound').set('x-twilio-signature',sign('/messages/twilio/inbound',start)).type('form').send(start).expect(200);
 const uncertain=await submitInquiry(db,inquiryInput({email:'sms-consent@example.test',phone:'+15555550101'}));await automated.deliverOne(db,config,async()=>{throw Error('Synthetic dropped response');});assert.equal((await db('customer_message_outbox').where({entity_id:uncertain.id}).first()).status,'unknown');assert.equal(await automated.deliverOne(db,config,async()=>{throw Error('No blind retry');}),false);
});
