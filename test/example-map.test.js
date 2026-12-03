// Labeled example sites on the Impact map (migration 0010, services.publicMapSites): examples show where each
// kind of work happens, clearly labeled, and never count as results.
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
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-examples-'));
  const config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  db = createDatabase(config); await db.migrate.latest(); await seed(db);
  ({ app, sessionStore } = createApp({ config, db, external: createExternal({ fetch: async () => { throw new Error('offline in tests'); } }) }));
});
after(async () => { await sessionStore?.close(); await db?.destroy(); await fs.rm(directory, { recursive: true, force: true }); });

const { EXAMPLES } = require('../db/migrations/202612030010_example_map_sites');

test('example sites are labeled on the map and never counted as results', async () => {
  const rows = await db('initiatives').whereIn('id', EXAMPLES.map(e => e[0]));
  assert.equal(rows.length, 7);
  assert.ok(rows.every(r => r.is_demo && r.active && r.name.startsWith('Example') && r.public_latitude !== null));
  const html = (await request(app).get('/impact-map').expect(200)).text;
  const markers = html.match(/class="map-marker[^"]*is-example"/g) || [];
  assert.ok(markers.length >= 7, `expected at least 7 example markers, got ${markers.length}`);
  assert.match(html, /<span class="stat-value">0<\/span> <span>sites with approved results<\/span>/);
  assert.match(html, /labeled examples show where SRCA is starting and the kinds of work it does\. They have no results yet\./);
  assert.match(html, /Example solar charging kiosk<small>Auki, Malaita · Example<\/small>/);
  assert.match(html, /data-example-only="yes"/);
  // The "every site with approved results" list and the counters stay empty.
  assert.match(html, /No approved field reports have been published yet/);
  const home = (await request(app).get('/').expect(200)).text;
  assert.match(home, /Sites with approved results<\/dt><dd>0<\/dd>/);
});

test('a real site with approved results is counted, and examples stay separate', async () => {
  const id = crypto.randomUUID(), staff = crypto.randomUUID();
  await db('staff_users').insert({ id: staff, email: `map-${staff.slice(0, 6)}@example.test`, display_name: 'Map tester', role: 'admin', password_hash: 'x' });
  await db('initiatives').insert({ id, slug: `real-site-${id.slice(0, 6)}`, name: 'Real community project', kind: 'project', pillar_id: 'education', locality: 'Honiara', public_latitude: -9.43, public_longitude: 159.95, is_demo: false, active: true });
  await db('field_entries').insert({ id: crypto.randomUUID(), initiative_id: id, recorded_by: staff, occurred_on: '2026-11-20', entry_type: 'visit', location_unavailable_reason: 'Office', status: 'approved', submission_hash: crypto.randomBytes(16).toString('hex') });
  try {
    const html = (await request(app).get('/impact-map').expect(200)).text;
    assert.match(html, /<span class="stat-value">1<\/span> <span>site with approved results<\/span>/);
    assert.match(html, /Real community project<small>Honiara<\/small>/, 'the real site carries no Example label');
    assert.ok((html.match(/is-example"/g) || []).length >= 7);
  } finally {
    await db('field_entries').where({ initiative_id: id }).delete(); await db('initiatives').where({ id }).delete(); await db('staff_users').where({ id: staff }).delete();
  }
});

test("SRCA's planned pilots show as Planned pilot pins linked to their card, with no results", async () => {
  const html = (await request(app).get('/impact-map').expect(200)).text;
  for (const [index, title] of [[1, 'Café and shave ice shop'], [2, 'Farming and gardens'], [3, 'HER Project']]) {
    assert.match(html, new RegExp(`href="/businesses#pilot-${index}"[^>]*data-name="${title}"[^>]*data-planned="yes"`), title);
  }
  assert.match(html, /Café and shave ice shop<small>Honiara \(Pematina Plaza or the port area\) · Planned pilot<\/small>/);
  assert.match(html, /3 planned pilots and \d+ labeled examples show where SRCA is starting/);
  assert.match(html, /<span class="stat-value">0<\/span> <span>sites with approved results<\/span>/);
  const businesses = (await request(app).get('/businesses').expect(200)).text;
  assert.match(businesses, /id="pilot-1"[\s\S]*?Café and shave ice shop/);
});
