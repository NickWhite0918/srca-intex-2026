// Changes from Wednesday's user testing (Maddie Matthews, Ballard Center): back-to-top button, About only about SRCA
// with the simple logo on the right, At a glance at the top of Impact, and the Solomon Islands context moved to Impact.
const { test, before, after } = require('node:test');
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
const { createExternal } = require('../src/external');

const connection = process.env.TEST_DATABASE_URL;
if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Set TEST_DATABASE_URL to a dedicated database whose name ends in _test. Integration tests clear only this database.');
let db, app, sessionStore, directory;
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-feedback-'));
  const config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config); await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: createExternal({ fetch: async () => { throw new Error('offline in tests'); } }) }));
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('About is only about SRCA, with the simple logo on the right and no full logo above', async () => {
  const html = (await request(app).get('/about').expect(200)).text;
  assert.match(html, /<section class="page-intro compact about-intro"[^>]*><div class="about-intro-text">[\s\S]*?<\/div><img class="about-mark" src="\/assets\/images\/logo-mark-large\.webp"/);
  const main = html.match(/<main\b[^>]*>[\s\S]*?<\/main>/);
  assert.ok(main, 'the About page renders main content');
  assert.doesNotMatch(main[0], /logo-full\.webp/, 'the About content has no full logo');
  assert.doesNotMatch(html, /Why this work matters|A brief history/, 'Solomon Islands context moved to Impact');
  await request(app).get('/assets/images/logo-mark-large.webp').expect(200).expect('Content-Type', /image\/webp/);
});

test('Impact opens with At a glance and now carries the Solomon Islands context', async () => {
  const html = (await request(app).get('/impact-map').expect(200)).text;
  const intro = html.indexOf('impact-intro'), glance = html.indexOf('class="glance'), map = html.indexOf('id="map"');
  assert.ok(intro > 0 && glance > intro && glance < map, 'At a glance sits right after the introduction, above the map');
  assert.match(html, /Why this work matters/);
  assert.match(html, /A brief history/);
  assert.ok(html.indexOf('Why this work matters') < html.indexOf('impact-count-heading'));
});

test('every public page has a back-to-top button that works without JavaScript', async () => {
  for (const url of ['/', '/about', '/our-work', '/impact-map', '/get-involved']) {
    const html = (await request(app).get(url).expect(200)).text;
    assert.match(html, /<a class="back-to-top" href="#main" hidden>[\s\S]*?Back to top[\s\S]*?<\/a><script src="\/assets\/back-to-top\.js[^"]*" defer>/, url);
  }
  await request(app).get('/assets/back-to-top.js').expect(200);
});
