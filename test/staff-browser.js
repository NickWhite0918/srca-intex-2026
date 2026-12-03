// Synthetic accounts on a dedicated _test database only; never run on the live site.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium, webkit, devices } = require('playwright');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');
async function main() {
  const connection = process.env.TEST_DATABASE_URL;
  if (!connection || !new URL(connection).pathname.endsWith('_test')) throw Error('Staff browser tests require a dedicated _test database.');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-staff-browser-'));
  const config = loadConfig({ DATABASE_URL: connection, DB_SSL: 'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), UPLOAD_DIRECTORY: directory });
  const db = createDatabase(config); let server, store;
  const report = [], evidence = path.join(__dirname, '../artifacts/staff-qa');
  await fs.mkdir(evidence, { recursive: true });
  try {
    await db.migrate.latest();
    await db.raw('TRUNCATE staff_users, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
    const runtime = createApp({ config, db }); store = runtime.sessionStore;
    server = await new Promise(resolve => { const running = runtime.app.listen(0, '127.0.0.1', () => resolve(running)); });
    config.origin = 'http://127.0.0.1:' + server.address().port;
    for (const profile of [{ name: 'desktop', engine: chromium, options: { viewport: { width: 1440, height: 1000 } } }, { name: 'iphone-webkit', engine: webkit, options: devices['iPhone 13'] }]) {
      const secret = newMfaSecret(), password = crypto.randomBytes(24).toString('hex');
      const admin = { id: crypto.randomUUID(), display_name: 'Synthetic browser admin', email: crypto.randomUUID() + '@example.test', role: 'admin', password_hash: await hashPassword(password), mfa_secret: encrypt(secret, config.encryptionKey) };
      await db('staff_users').insert(admin);
      const browser = await profile.engine.launch(profile.name === 'desktop' ? { args: ['--remote-debugging-port=9223'] } : {});
      const context = await browser.newContext({ ...profile.options, baseURL: config.origin });
      const recipient = await browser.newContext({ ...profile.options, baseURL: config.origin });
      const page = await context.newPage(), invited = await recipient.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message)); invited.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto('/login');
        const loginToken = await page.locator('input[name="_csrf"]').inputValue();
        const loginResponse = await page.request.post('/login', {
          form: { _csrf: loginToken, email: admin.email, password },
          maxRedirects: 0
        });
        assert.equal(loginResponse.status(), 302, 'Password sign-in must redirect to MFA.');
        assert.equal(loginResponse.headers().location, '/login/mfa');
        await page.goto('/login/mfa');
        await page.getByLabel('Authenticator code').fill(totp(admin.email, secret).generate());
        await page.getByRole('button', { name: 'Verify & sign in' }).click(); await page.waitForURL('**/admin');
        await page.getByRole('navigation', { name: 'Staff sections', exact: true }).getByRole('link', { name: 'Team', exact: true }).click(); await page.getByRole('heading', { name: 'Team', exact: true }).waitFor();
        if (profile.name === 'desktop') {
          const lighthouse = (await import('lighthouse')).default, cookies = await context.cookies();
          const result = await lighthouse(config.origin + '/admin/staff', { port: 9223, onlyCategories: ['accessibility'], output: 'json', logLevel: 'error', disableStorageReset: true, extraHeaders: { Cookie: cookies.map(c => c.name + '=' + c.value).join('; ') } });
          assert.ok(result.lhr.finalDisplayedUrl.includes('/admin/staff'));
          delete result.lhr.configSettings.extraHeaders;
          await fs.writeFile(path.join(evidence, 'lighthouse-accessibility.json'), JSON.stringify(result.lhr, null, 2));
          report.push({ check: 'Manage staff Lighthouse accessibility', score: Math.round(result.lhr.categories.accessibility.score * 100) });
          assert.ok(result.lhr.categories.accessibility.score >= 0.9);
        }
        await page.getByRole('button', { name: 'Invite staff', exact: true }).click();
        const email = crypto.randomUUID() + '@example.test';
        await page.getByLabel('Name', { exact: true }).fill('Synthetic teammate'); await page.getByLabel('Email', { exact: true }).fill(email);
        // Keyboard activation verifies the plain-form invitation path.
        await page.getByRole('dialog',{name:'Invite staff',exact:true}).getByLabel('Role',{exact:true}).selectOption('viewer');
        await page.getByRole('button', { name: 'Create invitation link' }).focus(); await page.keyboard.press('Enter');
        const link = await page.getByLabel('Private invitation link').inputValue();
        const requests = []; invited.on('request', req => requests.push(req.url()));
        await invited.goto(link); await invited.getByRole('heading', { name: 'Welcome, Synthetic teammate.' }).waitFor();
        assert.ok(requests.every(url => !url.includes(link.split('#')[1])), 'Invitation token must not be in a network URL.');
        assert.ok(!invited.url().includes('#'));
        await invited.getByLabel('Password', { exact: true }).fill(password); await invited.getByLabel('Confirm password', { exact: true }).fill(password);
        await invited.getByRole('button', { name: 'Set password & continue to MFA' }).click(); await invited.waitForURL('**/login/mfa');
        const mfaSecret = await invited.locator('.secret').textContent();
        await invited.getByLabel('Authenticator code').fill(totp(email, mfaSecret).generate()); await invited.getByRole('button', { name: 'Verify & sign in' }).click(); await invited.waitForURL('**/admin');
        assert.equal(await invited.getByRole('link', { name: 'Team', exact: true }).count(), 0);
        const user = await db('staff_users').where({ email }).first(); assert.equal(user.role, 'viewer'); assert.ok(user.mfa_secret);
        await page.goto('/admin/staff');
        assert.ok(page.url().endsWith('/admin/staff'), 'Administrator session must remain signed in: ' + page.url());
        const card = page.locator(`[data-staff-id="${user.id}"]`);
        assert.equal(await card.count(), 1, 'New teammate must appear in the administrator account list.');
        await card.getByText('Manage account',{exact:true}).click();
        await card.getByLabel('Role', { exact: true }).selectOption('editor'); await card.getByRole('button', { name: 'Review access change' }).click();
        await page.getByLabel('I confirm this access change.').check(); await page.getByRole('button', { name: 'Save staff access' }).click(); await page.waitForURL('**/admin/team?saved=yes#people');
        await page.reload(); assert.equal(await card.getByLabel('Role', { exact: true }).inputValue(), 'editor');
        await invited.goto('/admin'); await invited.waitForURL('**/login');
        const accessControl = card.getByLabel('Account access');
        if (!await accessControl.isVisible()) await card.getByText('Manage account', { exact: true }).click();
        await accessControl.selectOption('false'); await card.getByRole('button', { name: 'Review access change' }).click();
        await page.getByLabel('I confirm this access change.').check(); await page.getByRole('button', { name: 'Save staff access' }).click(); await page.waitForURL('**/admin/team?saved=yes#people');
        assert.equal((await db('staff_users').where({ id: user.id }).first()).active, false);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: path.join(evidence, profile.name + '-manage-staff.png'), fullPage: true });
        assert.deepEqual(errors, []);
        report.push({ profile: profile.name, checks: ['invite through keyboard', 'fragment link and password setup', 'MFA enrollment', 'viewer restrictions', 'confirmed role change', 'session revocation', 'disable', 'refresh persistence', 'no page overflow'], passed: true });
      } finally { await recipient.close(); await context.close(); await browser.close(); }
    }
    await fs.writeFile(path.join(evidence, 'summary.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally { if (server) await new Promise(resolve => server.close(resolve)); await store?.close(); await db.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
