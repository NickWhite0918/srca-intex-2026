// Monthly (recurring) Stripe gifts (src/recurring-gifts.js): later months are recorded, failed payments and
// cancellations update the status, and the CRM tags monthly donors. Also the CRM card and stage meanings.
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
const { createStripe } = require('../src/donations');

const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Set TEST_DATABASE_URL to a dedicated database whose name ends in _test. Integration tests clear only this database.');
const offline = () => createExternal({ fetch: async () => { throw new Error('offline in tests'); } });
const password = crypto.randomBytes(24).toString('hex');
const csrf = html => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
let db, app, sessionStore, config, directory, admin, manager, viewer;
const webhookSecret = 'whsec_test_recurring';
const sign = body => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${crypto.createHmac('sha256', webhookSecret).update(`${t}.${body}`).digest('hex')}`; };
const send = (type, object) => { const body = JSON.stringify({ id: 'evt_' + crypto.randomBytes(6).toString('hex'), type, data: { object } }); return request(app).post('/stripe/webhook').set('content-type', 'application/json').set('stripe-signature', sign(body)).send(body).expect(200); };
const checkout = { id: 'cs_test_monthlygift', object: 'checkout.session', status: 'complete', payment_status: 'paid', mode: 'subscription', amount_total: 2500, currency: 'usd', livemode: false, subscription: 'sub_monthly1', customer_details: { email: 'monthly@example.test', name: 'Mona Thly', address: { country: 'US' } } };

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
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-recurring-'));
  config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config);
  await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: offline(), stripe: createStripe({ secretKey: 'sk_test_fake123', webhookSecret, fetch: async () => { throw new Error('no Stripe API calls in these tests'); } }) }));
});
beforeEach(async () => {
  await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
  admin = await addStaff('admin', 'Avery Admin');
  manager = await addStaff('crm-manager', 'Morgan Manager');
  viewer = await addStaff('viewer', 'Vic Viewer');
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('a monthly gift is tracked, and each later month is recorded once', async () => {
  await send('checkout.session.completed', checkout);
  const contact = await db('contacts').where({ email: 'monthly@example.test' }).first();
  let gift = await db('recurring_gifts').where({ stripe_subscription_id: 'sub_monthly1' }).first();
  assert.deepEqual([gift.status, gift.amount_cents, gift.contact_id], ['active', 2500, contact.id]);
  // The first invoice is the Checkout payment, already recorded.
  await send('invoice.paid', { id: 'in_first1', subscription: 'sub_monthly1', billing_reason: 'subscription_create', amount_paid: 2500, currency: 'usd', livemode: false });
  assert.equal(await db('donations').count('* as n').first().then(r => Number(r.n)), 1);
  // Month two arrives (newer Stripe API shape), and a retry of the same event records nothing new.
  const month2 = { id: 'in_month2', parent: { subscription_details: { subscription: 'sub_monthly1' } }, billing_reason: 'subscription_cycle', amount_paid: 2500, currency: 'usd', livemode: false, customer_email: 'monthly@example.test' };
  await send('invoice.paid', month2); await send('invoice.paid', month2);
  const gifts = await db('donations').orderBy('received_at');
  assert.deepEqual(gifts.map(g => [g.frequency, g.amount_cents, g.contact_id]), [['monthly', 2500, contact.id], ['monthly', 2500, contact.id]]);
  assert.equal(gifts[1].stripe_session_id, 'in_month2');
  assert.match((await db('contact_notes').where({ contact_id: contact.id }).orderBy('created_at', 'desc').first()).body, /Monthly gift of \$25 received/);
  gift = await db('recurring_gifts').where({ stripe_subscription_id: 'sub_monthly1' }).first();
  assert.ok(gift.last_paid_at);
});

test('a gift can go to a focus area, which shows in the CRM, Donation history and later months', async () => {
  const { readGift } = require('../src/donations');
  assert.deepEqual(readGift({ amount: '50', focus: 'education' }).focus, { id: 'education', title: 'Focus area: Education' });
  assert.equal(readGift({ amount: '50', focus: '' }).focus, undefined, 'blank means where it is needed most');
  assert.equal(readGift({ amount: '50', focus: 'anything-else' }).focus, undefined, 'unknown choices are ignored');
  await send('checkout.session.completed', { ...checkout, metadata: { frequency: 'monthly', source: 'home-give-box', focus: 'basic-needs', designation: 'Focus area: Clean water & shelter' } });
  const contact = await db('contacts').where({ email: 'monthly@example.test' }).first();
  assert.match((await db('contact_notes').where({ contact_id: contact.id }).first()).body, /Gave \$25 monthly for Clean water & shelter online/);
  await send('invoice.paid', { id: 'in_focus2', parent: { subscription_details: { subscription: 'sub_monthly1' } }, billing_reason: 'subscription_cycle', amount_paid: 2500, currency: 'usd', livemode: false });
  assert.deepEqual((await db('donations').orderBy('received_at')).map(g => g.designation), ['Focus area: Clean water & shelter', 'Focus area: Clean water & shelter']);
  const page = await (await login(admin)).get('/admin/donations').expect(200);
  assert.match(page.text, /Focus area: Clean water &amp; shelter/); assert.doesNotMatch(page.text, /Sponsors: Focus area/);
  const home = await request(app).get('/').expect(200);
  assert.match(home.text, /Where should your gift go\?/); assert.match(home.text, /<select name="focus"><option value="">Where it’s needed most/);
  assert.equal(((await request(app).get('/get-involved').expect(200)).text.match(/type="radio" name="(focus|pillar)" value="(education|basic-needs|job-creation)?"/g) || []).length, 4, 'Get involved offers four focus cards');
});

test('failed payments and cancellations update the status and add a CRM note', async () => {
  await send('checkout.session.completed', checkout);
  const contact = await db('contacts').where({ email: 'monthly@example.test' }).first();
  await send('customer.subscription.updated', { id: 'sub_monthly1', status: 'past_due' });
  assert.equal((await db('recurring_gifts').first()).status, 'past_due');
  await send('customer.subscription.updated', { id: 'sub_monthly1', status: 'active' });
  assert.equal((await db('recurring_gifts').first()).status, 'active');
  await send('customer.subscription.deleted', { id: 'sub_monthly1', status: 'canceled' });
  const gift = await db('recurring_gifts').first();
  assert.equal(gift.status, 'canceled'); assert.ok(gift.canceled_at);
  const notes = (await db('contact_notes').where({ contact_id: contact.id })).map(n => n.body).join('\n');
  assert.match(notes, /payment failed/); assert.match(notes, /active again/); assert.match(notes, /canceled in Stripe/);
  // A subscription Stripe knows about but the site never saw is ignored, not an error.
  await send('customer.subscription.deleted', { id: 'sub_unknown', status: 'canceled' });
});

test('the CRM tags monthly donors on the board and lists the gift on the lead page', async () => {
  await send('checkout.session.completed', checkout);
  const contact = await db('contacts').where({ email: 'monthly@example.test' }).first();
  const agent = await login(admin);
  const board = (await agent.get('/admin/contacts?view=board').expect(200)).text;
  assert.match(board, /<span class="tag recurring">Monthly donor \(test\)<\/span>/);
  const lead = (await agent.get(`/admin/contacts/${contact.id}`).expect(200)).text;
  assert.match(lead, /Monthly gifts/); assert.match(lead, /\$25 USD a month/); assert.match(lead, />Active</);
  await send('customer.subscription.updated', { id: 'sub_monthly1', status: 'past_due' });
  assert.match((await agent.get('/admin/contacts?view=board').expect(200)).text, /Monthly gift: payment issue/);
});

test('board columns explain each stage, and Closed reads as not moving forward', async () => {
  const agent = await login(admin);
  const board = (await agent.get('/admin/contacts?view=board').expect(200)).text;
  assert.match(board, /<p class="crm-column-help">Gave or agreed to partner\. Keep them updated\.<\/p>/);
  assert.match(board, /<p class="crm-column-help">Not moving forward: declined, stopped replying after follow-ups, or not a fit\. History is kept\.<\/p>/);
  await db('contacts').insert({ id: crypto.randomUUID(), email: 'card@example.test', display_name: 'Card Person', country: 'USA', type: 'donor', organization: 'Card Org' });
  const html = (await agent.get('/admin/contacts?view=board').expect(200)).text;
  assert.match(html, /<option value="Closed" >Closed \(not moving forward\)<\/option>/);
  assert.match(html, /class="crm-card-head"[\s\S]*?Card Org[\s\S]*?class="crm-card-person">Card Person/);
  assert.match(html, /<details class="crm-card-actions"><summary>Move or assign/);
  assert.doesNotMatch(html, /No phone recorded/);
});

test('the older starter wording on the example business is replaced, and edited text is left alone', async () => {
  const id = '10000000-0000-4000-8000-000000000003';
  const before = await db('initiatives').where({ id }).first('summary');
  await db('initiatives').where({ id }).update({ summary: 'Sample business for testing employment and revenue reporting.' });
  await require('../db/migrations/202612030009_example_business_description').up(db);
  assert.equal((await db('initiatives').where({ id }).first('summary')).summary, 'Example business showing how approved employment and revenue reports appear on the site.');
  await db('initiatives').where({ id }).update({ summary: 'Our real business, edited by SRCA staff.' });
  await require('../db/migrations/202612030009_example_business_description').up(db);
  assert.equal((await db('initiatives').where({ id }).first('summary')).summary, 'Our real business, edited by SRCA staff.');
  await db('initiatives').where({ id }).update({ summary: before.summary });
  assert.doesNotMatch((await request(app).get('/businesses').expect(200)).text, /Sample business for testing/);
});
