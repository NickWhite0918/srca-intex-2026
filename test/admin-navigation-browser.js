// Focused signed-in navigation/permission check; isolated synthetic _test data only.
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs/promises');
const { chromium, webkit, devices } = require('playwright');
const { loadConfig } = require('../src/config'), { createDatabase } = require('../src/db'), { createApp } = require('../src/app');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw Error('Use a dedicated _test database.');
(async () => {
  let db, store, server;
  try {
    const config = loadConfig({ DATABASE_URL: url, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') });
    db = createDatabase(config); await db.migrate.latest();
    const runtime = createApp({ config, db, external: { rate: async () => null, weather: async () => null } }); store = runtime.sessionStore;
    server = await new Promise(r => { const s = runtime.app.listen(0, '127.0.0.1', () => r(s)); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    await fs.mkdir('artifacts/navigation-qa', { recursive: true });
    for (const [name, engine, options] of [['desktop', chromium, { viewport: { width: 1366, height: 900 } }], ['iphone', webkit, devices['iPhone 13']]]) {
      const secret = newMfaSecret(), password = crypto.randomBytes(20).toString('hex'), email = crypto.randomUUID() + '@example.test';
      await db('staff_users').insert({ id: crypto.randomUUID(), display_name: 'Synthetic navigation admin', email, role: 'admin', password_hash: await hashPassword(password), mfa_secret: encrypt(secret, config.encryptionKey) });
      const browser = await engine.launch();
      try {
        const context = await browser.newContext({ ...options, baseURL: origin }), page = await context.newPage(), errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.goto('/login'); await page.getByLabel('Email', { exact: true }).fill(email); await page.getByLabel('Password', { exact: true }).fill(password);
        await page.getByRole('button', { name: 'Continue', exact: false }).click(); await page.getByLabel('Authenticator code').fill(totp(email, secret).generate());
        await page.getByRole('button', { name: 'Verify & sign in', exact: false }).click();
        const sections = page.getByRole('navigation', { name: 'Staff sections', exact: true });
        await sections.getByRole('link', { name: 'CRM & relationships', exact: true }).click();
        await page.getByRole('navigation', { name: 'CRM & relationships pages', exact: true }).getByRole('link', { name: 'All contacts', exact: true }).click();
        await page.getByRole('heading', { name: 'All contacts', exact: true }).waitFor();
        await sections.getByRole('link', { name: 'Site content', exact: true }).click();
        await page.getByRole('navigation', { name: 'Site content pages', exact: true }).getByRole('link', { name: 'Stories', exact: true }).click();
        assert.equal(await page.locator('section.content-group').count(), 1);
        await sections.getByRole('link', { name: 'Settings & activity', exact: true }).click();
        await page.getByLabel('Private Slack incoming webhook URL').waitFor();
        await sections.getByRole('link', { name: 'Communications', exact: true }).click();
        assert.equal(await page.getByLabel('Private Slack incoming webhook URL').count(), 0);
        await sections.getByRole('link', { name: 'Team & access', exact: true }).click();
        await page.getByRole('navigation', { name: 'Team & access pages', exact: true }).getByRole('link', { name: 'Invitations', exact: true }).click();
        await page.getByRole('button', { name: 'Create invitation link', exact: true }).waitFor();
        await page.getByRole('link', { name: 'Roles & access', exact: true }).click();
        await page.getByRole('button', { name: 'Preview as Field worker', exact: true }).click();
        await page.getByRole('button', { name: 'Exit role preview', exact: true }).waitFor();
        assert.equal(await sections.getByRole('link', { name: 'CRM & relationships', exact: true }).count(), 0);
        assert.equal(await sections.getByRole('link', { name: 'Communications', exact: true }).count(), 0);
        assert.equal(await sections.getByRole('link', { name: 'Team & access', exact: true }).count(), 0);
        await sections.getByRole('link', { name: 'Field operations', exact: true }).click();
        assert.equal(await page.getByRole('link', { name: 'Sync conflicts', exact: true }).count(), 0);
        await page.getByRole('link', { name: 'Pending review', exact: true }).click();
        await page.getByRole('heading', { name: 'Pending review', exact: true }).waitFor();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        assert.equal(overflow, false, name + ' horizontal overflow');
        await page.screenshot({ path: 'artifacts/navigation-qa/' + name + '-field-preview.png', fullPage: true });
        await page.getByRole('button', { name: 'Exit role preview', exact: true }).click();
        await sections.getByRole('link', { name: 'Team & access', exact: true }).waitFor();
        assert.equal(await sections.getByRole('link', { name: 'Team & access', exact: true }).count(), 1);
        assert.deepEqual(errors, []); await context.close(); console.log(name + ' grouped navigation, tabs and role preview: passed');
      } finally { await browser.close(); }
    }
  } finally { await new Promise(r => server ? server.close(r) : r()); await store?.close(); await db?.destroy(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
