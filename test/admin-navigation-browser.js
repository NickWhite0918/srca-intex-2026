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
        await sections.getByRole('link', { name: 'Donors & Partners', exact: true }).click();
        await page.getByRole('heading', { name: 'Donors & Partners', exact: true }).waitFor();
        assert.equal(await page.locator('.workspace-tabs').count(),0);
        assert.equal(await page.locator('#crm-board-region').count(),0,'the table is the default view');
        await Promise.all([page.waitForURL(url=>url.searchParams.get('view')==='board'),page.getByLabel('Board',{exact:true}).check()]);
        await page.locator('#crm-board-region').waitFor();
        await sections.getByRole('link', { name: 'Site content', exact: true }).click();
        await page.waitForURL('**/admin/content'); await page.waitForLoadState('load');
        await Promise.all([page.waitForURL(url=>url.searchParams.get('section')==='photos'),(async()=>{await page.getByLabel('Content type',{exact:true}).selectOption('photos');await page.getByRole('button',{name:'Apply filters',exact:true}).click();})()]);
        assert.equal(await page.locator('main table').count(),1);
        await page.getByRole('link',{name:'Home · Banner',exact:true}).waitFor();
        await sections.getByRole('link', { name: 'Team', exact: true }).click();
        await page.getByRole('button',{name:'Invite staff',exact:true}).click();
        const invite=page.getByRole('dialog',{name:'Invite staff',exact:true});await invite.waitFor();
        await invite.getByLabel('Name',{exact:true}).fill('Synthetic unsent invite');await page.keyboard.press('Escape');assert.equal(await invite.isVisible(),false);
        assert.ok(await page.locator('.team-person').count()>0);
        await page.screenshot({path:'artifacts/navigation-qa/'+name+'-compact-team.png',fullPage:true});
        const role=page.locator('details.compact-role').filter({hasText:'Field worker'});await role.locator('summary').first().click();
        await page.getByRole('button', { name: 'Preview site as Field worker', exact: true }).click();
        await page.getByRole('button', { name: 'Exit role preview', exact: true }).waitFor();
        assert.equal(await sections.getByRole('link', { name: 'Donors & Partners', exact: true }).count(), 0);
        assert.equal(await sections.getByRole('link', { name: 'Team', exact: true }).count(), 0);
        await sections.getByRole('link', { name: 'Review', exact: true }).click();
        await Promise.all([page.waitForURL('**status=pending'),(async()=>{await page.getByLabel('Show',{exact:true}).selectOption('pending');await page.getByRole('button',{name:'Apply filters',exact:true}).click();})()]);
        assert.equal(await page.getByLabel('Show',{exact:true}).locator('option[value="conflict"]').count(),0);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        assert.equal(overflow, false, name + ' horizontal overflow');
        await page.screenshot({ path: 'artifacts/navigation-qa/' + name + '-field-preview.png', fullPage: true });
        await page.getByRole('button', { name: 'Exit role preview', exact: true }).click();
        await sections.getByRole('link', { name: 'Team', exact: true }).waitFor();
        assert.equal(await sections.getByRole('link', { name: 'Team', exact: true }).count(), 1);
        assert.deepEqual(errors, []); await context.close(); console.log(name + ' compact pages, modal and role preview: passed');
      } finally { await browser.close(); }
    }
  } finally { await new Promise(r => server ? server.close(r) : r()); await store?.close(); await db?.destroy(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
