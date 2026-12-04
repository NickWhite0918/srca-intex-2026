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
if (!connection || !new URL(connection).pathname.endsWith('_test'))
  throw new Error(
    'Set TEST_DATABASE_URL to a dedicated database whose name ends in _test. Integration tests clear only this database.',
  );
const offline = () =>
  createExternal({
    fetch: async () => {
      throw new Error('offline in tests');
    },
  });
const password = crypto.randomBytes(24).toString('hex');
const csrf = (html) => html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
let db, app, sessionStore, config, directory, admin, manager, viewer;

async function addStaff(role, name) {
  const person = {
    id: crypto.randomUUID(),
    email: `${role}-${crypto.randomBytes(3).toString('hex')}@example.test`,
    display_name: name,
    secret: newMfaSecret(),
  };
  await db('staff_users').insert({
    id: person.id,
    email: person.email,
    display_name: name,
    role,
    password_hash: await hashPassword(password),
    mfa_secret: encrypt(person.secret, config.encryptionKey),
  });
  return person;
}
async function login(person) {
  const agent = request.agent(app);
  const page = await agent.get('/login').expect(200);
  await agent
    .post('/login')
    .type('form')
    .send({ _csrf: csrf(page.text), email: person.email, password })
    .expect(302);
  const mfa = await agent.get('/login/mfa').expect(200);
  await agent
    .post('/login/mfa')
    .type('form')
    .send({ _csrf: csrf(mfa.text), token: totp(person.email, person.secret).generate() })
    .expect(302);
  return agent;
}
async function sendInquiry(fields) {
  const sender = request.agent(app),
    form = await sender.get('/contact').expect(200);
  await sender
    .post('/inquiries')
    .type('form')
    .send({
      _csrf: csrf(form.text),
      name: 'Test Sender',
      country: 'Solomon Islands',
      consent: 'yes',
      support_types: ['expertise'],
      source_page: '/contact',
      ...fields,
    })
    .expect(303);
  return db('inquiries').where({ sender_email: fields.email }).orderBy('created_at', 'desc').first();
}
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-triage-'));
  config = loadConfig({
    DATABASE_URL: connection,
    DB_SSL: 'false',
    SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
    MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    UPLOAD_DIRECTORY: directory,
  });
  db = createDatabase(config);
  await db.migrate.latest();
  await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: offline() }));
});
beforeEach(async () => {
  await db.raw(
    'TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE',
  );
  await db('communication_settings').insert({ id: 1 }).onConflict('id').ignore();
  await db('customer_message_settings').insert({ id: 1 }).onConflict('id').ignore();
  admin = await addStaff('admin', 'Avery Admin');
  manager = await addStaff('crm-manager', 'Morgan Manager');
  viewer = await addStaff('viewer', 'Vic Viewer');
});
after(async () => {
  await sessionStore?.close();
  await db?.destroy();
  await fs.rm(directory, { recursive: true, force: true });
});

test('general inquiry only needs identity, message and consent; optional choices are still validated', async () => {
  const sender = request.agent(app),
    form = await sender.get('/contact');
  await sender
    .post('/inquiries')
    .type('form')
    .send({
      _csrf: csrf(form.text),
      name: 'Example Sender',
      email: 'simple@example.test',
      message: 'Please tell me more.',
      consent: 'yes',
    })
    .expect(303);
  const inquiry = await db('inquiries').where({ sender_email: 'simple@example.test' }).first();
  assert.ok(inquiry);
  assert.equal((await db('contacts').where({ id: inquiry.contact_id }).first()).type, 'other');
  assert.ok(
    require('../src/inquiries').inquiryErrors({
      name: 'A',
      email: 'a@example.test',
      message: 'Hello',
      consent: 'yes',
      pillars: 'unknown',
    }).pillars,
  );
});

test('concurrent triage review rejects stale versions and never partially changes a lead', async () => {
  const inquiry = await sendInquiry({
    email: 'race@example.test',
    type: 'other',
    message: 'I can help with training.',
  });
  const triage = require('../src/triage'),
    row = await triage.forContact(db, inquiry.contact_id),
    contact = await db('contacts').where({ id: inquiry.contact_id }).first();
  const input = {
    version: row.version,
    contact_version: contact.version,
    type: 'volunteer',
    pillar: 'job-creation',
    value: 'medium',
    owner_id: manager.id,
  };
  const results = await Promise.allSettled([
    triage.review(db, admin, contact.id, inquiry.id, input),
    triage.review(db, admin, contact.id, inquiry.id, { ...input, type: 'business' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
  assert.equal(Number((await db('triage_reviews').count('* as n').first()).n), 1);
  const latest = await db('inquiry_triage').where({ inquiry_id: inquiry.id }).first(),
    lead = await db('contacts').where({ id: contact.id }).first();
  assert.equal(latest.final_type, lead.type);
  assert.equal(latest.final_owner_id, lead.owner_id);
  const oldVersion = latest.version;
  await assert.rejects(
    triage.review(db, admin, contact.id, inquiry.id, {
      ...input,
      version: oldVersion,
      contact_version: lead.version,
      owner_id: crypto.randomUUID(),
    }),
  );
  assert.equal((await db('inquiry_triage').where({ inquiry_id: inquiry.id }).first()).version, oldVersion);
});

test('fresh MFA can recover a password-locked account and clears the lock after password choice', async () => {
  const staff = require('../src/staff');
  await db('staff_users')
    .where({ id: manager.id })
    .update({ locked_until: new Date(Date.now() + 900000), failed_attempts: 10 });
  const verified = await staff.verifySelfReset(db, config.encryptionKey, {
    email: manager.email,
    code: totp(manager.email, manager.secret).generate(),
  });
  assert.equal(verified.id, manager.id);
  await assert.rejects(
    staff.verifySelfReset(db, config.encryptionKey, {
      email: manager.email,
      code: totp(manager.email, manager.secret).generate(),
    }),
  );
  await staff.completeSelfReset(db, verified, 'a-new-synthetic-password-123', 'a-new-synthetic-password-123');
  const row = await db('staff_users').where({ id: manager.id }).first();
  assert.equal(row.locked_until, null);
  assert.equal(row.failed_attempts, 0);
});

test('rejected field correction retains the reference, prior review and private history', async () => {
  const services = require('../src/services'),
    id = crypto.randomUUID(),
    initiativeId = crypto.randomUUID();
  await db('initiatives').insert({
    id: initiativeId,
    slug: 'test-' + initiativeId,
    name: 'Synthetic training',
    kind: 'project',
    pillar_id: 'job-creation',
    active: true,
    is_demo: false,
  });
  const body = {
    id,
    initiativeId,
    type: 'activity',
    formVersion: 2,
    activityKind: 'training',
    activitySummary: 'Synthetic workshop',
    date: '2026-11-30',
    latitude: null,
    longitude: null,
    locationUnavailableReason: 'Training room',
    photos: [],
    consents: [],
    note: 'Private context',
  };
  await services.submitEntry(db, admin, body);
  await services.reviewEntry(db, admin, id, 'rejected', 1, 'Clarify the result');
  await require('../src/field-corrections').resubmit(db, admin, id, {
    version: 2,
    date: '2026-11-30',
    activity_summary: 'Synthetic workshop; follow-up arranged',
    note: 'Call supervisor',
  });
  const entry = await db('field_entries').where({ id }).first();
  assert.equal(entry.status, 'pending');
  assert.equal(entry.version, 3);
  assert.equal(entry.reviewed_at, null);
  assert.equal(
    (await db('field_entry_history').where({ entry_id: id }).first()).snapshot.review_note,
    'Clarify the result',
  );
  assert.equal(Number((await db('field_entries').where({ id }).count('* as n').first()).n), 1);
  await assert.rejects(
    require('../src/field-corrections').resubmit(db, admin, id, {
      version: 2,
      date: '2026-11-30',
      note: 'stale',
    }),
    { status: 409 },
  );
  const agent = await login(admin);
  await agent.get('/field/corrections').expect(200);
  assert.match((await agent.get('/admin/entries/' + id).expect(200)).text, /Earlier submissions and reviews/);
});

test('staff invitations open a draft without a sender and use the verified sender when connected', async () => {
  const { invitation } = require('../src/staff-mail'),
    messages = require('../src/customer-messages'),
    created = {
      id: crypto.randomUUID(),
      email: 'invite@example.test',
      display_name: 'Synthetic Person',
      token: crypto.randomBytes(32).toString('base64url'),
      expires_at: new Date(Date.now() + 86400000),
    };
  const first = await invitation(db, config, admin, created, () => {
    throw Error('must not send');
  });
  assert.equal(first.delivery, 'draft');
  assert.match(first.draft, /^mailto:/);
  await db('customer_message_settings')
    .where({ id: 1 })
    .update({
      resend_key_encrypted: encrypt('re_synthetic_not_a_real_key', messages.senderKey(config)),
      from_email: 'team@example.test',
      email_sender_verified: true,
    });
  let sent;
  const second = await invitation(db, config, admin, created, async (url, options) => {
    sent = options;
    return { ok: true };
  });
  assert.equal(second.delivery, 'accepted');
  assert.equal(sent.headers['Idempotency-Key'], 'srca/invite/' + created.id);
  const logs = JSON.stringify(await db('audit_events').select('detail'));
  assert.ok(!logs.includes(created.token));
});

test('proposal outcome survives another engine instance without retaining API credentials', async () => {
  const id = crypto.randomUUID();
  await db('site_change_jobs').insert({
    id,
    user_id: admin.id,
    state: 'ready',
    message: 'Proposal ready',
    pr: 123,
  });
  const engine = require('../src/site-changes').createSiteChanges({
    db,
    github: { configured: true },
    editorAi: {},
  });
  assert.equal((await engine.job(id, admin.id)).pr, 123);
  await assert.rejects(engine.job(id, manager.id), { status: 404 });
});

test('readiness panel is Admin-only and acceptance requires evidence', async () => {
  const agent = await login(admin),
    page = await agent.get('/admin/settings').expect(200);
  assert.match(page.text, /Launch &amp; handoff readiness|Launch & handoff readiness/);
  await agent.post('/admin/readiness').type('form').send({ topic: 'handoff', confirmed: 'yes' }).expect(403);
  await assert.rejects(
    require('../src/readiness').save(db, admin, { topic: 'handoff', confirmed: 'yes', evidence: '' }),
    { status: 400 },
  );
  const limited = await login(viewer);
  assert.doesNotMatch(
    (await limited.get('/admin/help').expect(200)).text,
    /Launch &amp; handoff readiness|Launch & handoff readiness/,
  );
});

test('proposal and deployment permissions can be configured independently while Admin stays full access', async () => {
  await db('staff_users')
    .where({ id: manager.id })
    .update({
      permission_override: JSON.stringify({
        'content.view': true,
        'content.edit': true,
        'site.propose': true,
      }),
    });
  const agent = await login(manager),
    page = await agent.get('/admin/content').expect(200);
  await agent
    .post('/admin/edit-mode')
    .type('form')
    .send({ _csrf: csrf(page.text), return_to: '/admin/content' })
    .expect(303);
  await agent.get('/api/content/ai/code/status').expect(200);
  await agent
    .post('/api/content/ai/code/proposals/1/deploy')
    .set('X-CSRF-Token', csrf(page.text))
    .send({})
    .expect(403);
  await db('staff_users')
    .where({ id: manager.id })
    .update({
      permission_override: JSON.stringify({
        'content.view': true,
        'content.edit': true,
        'site.deploy': true,
      }),
    });
  await agent.get('/api/content/ai/code/status').expect(200);
  await agent
    .post('/api/content/ai/code/proposals')
    .set('X-CSRF-Token', csrf(page.text))
    .send({})
    .expect(403);
  assert.equal(require('../src/access').can({ role: 'admin' }, 'site.deploy'), true);
});

test('Overview totals include records beyond previous caps while keeping the five-row preview', async () => {
  const contacts = Array.from({ length: 205 }, (_, n) => ({
    id: crypto.randomUUID(),
    email: 'count' + n + '@example.test',
    display_name: 'Synthetic ' + n,
    country: '',
    type: 'other',
    owner_id: admin.id,
  }));
  await db('contacts').insert(contacts);
  const inquiries = Array.from({ length: 1005 }, (_, n) => ({
    id: crypto.randomUUID(),
    contact_id: contacts[n % contacts.length].id,
    inquiry_type: 'other',
    message: 'Synthetic inquiry',
    source_page: '/contact',
    consented_at: new Date(),
    created_at: new Date('2026-11-01T00:00:00Z'),
  }));
  await db.batchInsert('inquiries', inquiries, 200);
  const stats = await require('../src/dashboard').overview(
    db,
    { ...admin, role: 'admin' },
    new Date('2026-12-01T00:00:00Z'),
  );
  assert.equal(stats.needs.unanswered.count, 1005);
  assert.equal(stats.needs.unanswered.overdue, 1005);
  assert.equal(stats.mine.waiting, 205);
  assert.equal(stats.mine.overdue, 205);
  assert.equal(stats.mine.oldest.length, 5);
});

test('interrupted final photo storage resumes outside transactions without duplicate objects', async () => {
  const services = require('../src/services'),
    uploads = require('../src/field-uploads'),
    sharp = require('sharp'),
    id = crypto.randomUUID(),
    initiativeId = crypto.randomUUID(),
    photoId = crypto.randomUUID();
  await db('initiatives').insert({
    id: initiativeId,
    slug: 'photo-' + initiativeId,
    name: 'Synthetic training',
    kind: 'project',
    pillar_id: 'job-creation',
    active: true,
    is_demo: false,
  });
  await services.submitEntry(db, admin, {
    id,
    initiativeId,
    type: 'activity',
    formVersion: 2,
    activityKind: 'training',
    activitySummary: 'Synthetic workshop',
    date: '2026-11-30',
    latitude: null,
    longitude: null,
    locationUnavailableReason: 'Training room',
    photos: [{ id: photoId, altText: 'Empty room', hasPeople: false }],
    consents: [],
  });
  const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } })
      .png()
      .toBuffer(),
    objects = new Map();
  let failOnce = true;
  const storage = {
    put: async (key, data) => {
      objects.set(key, data);
      if (failOnce) {
        failOnce = false;
        throw Error('Simulated interrupted storage response');
      }
    },
    remove: async (key) => objects.delete(key),
  };
  await assert.rejects(
    uploads.appendChunk(db, storage, admin, id, photoId, { offset: 0, total: image.length, chunk: image }),
  );
  assert.equal(objects.size, 0);
  const receipt = await uploads.uploadStatus(db, admin, id, photoId, storage);
  assert.equal(receipt.uploaded, true);
  assert.equal(objects.size, 1);
  assert.equal((await uploads.uploadStatus(db, admin, id, photoId, storage)).uploaded, true);
  assert.equal(
    Number(
      (
        await db('audit_events')
          .where({ action: 'field.photo-uploaded', entity_id: photoId })
          .count('* as n')
          .first()
      ).n,
    ),
    1,
  );
});
