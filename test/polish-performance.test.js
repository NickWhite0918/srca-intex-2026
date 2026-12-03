// December 3 polish pass: page banners offer a phone-size copy so slow mobile connections download far less.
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
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-perf-'));
  const config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config); await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: createExternal({ fetch: async () => { throw new Error('offline in tests'); } }) }));
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

test('page banners list a smaller phone copy that exists and is much lighter than the full photo', async () => {
  for (const [url, small, full] of [['/impact-map', 'impact-banner-800.webp', 'impact-banner.webp'], ['/get-involved', 'involved-banner-800.webp', 'involved-banner.webp'], ['/businesses', 'business-banner-800.webp', 'business-banner.webp'], ['/accountability', 'accountability-banner-640.webp', 'accountability-banner.webp']]) {
    const html = (await request(app).get(url).expect(200)).text;
    assert.match(html, new RegExp(`srcset="/assets/images/${small.replace('.', '\\.')} \\d+w, /assets/images/${full.replace('.', '\\.')} \\d+w"`), url);
    const [a, b] = await Promise.all([small, full].map(name => fs.stat(path.join(__dirname, '../public/images', name))));
    assert.ok(a.size < b.size * 0.6, `${small} should be well under ${full}`);
    await request(app).get(`/assets/images/${small}`).expect(200).expect('Content-Type', /image\/webp/);
  }
});
