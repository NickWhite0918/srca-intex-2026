// Synthetic, dedicated-test-database browser checks. Never point this at the shared site.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { chromium, webkit, devices } = require('playwright');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../db/seed');
const { hashPassword, encrypt, newMfaSecret, totp } = require('../src/security');

async function main() {
  const connection = process.env.TEST_DATABASE_URL;
  if (!connection || !new URL(connection).pathname.endsWith('_test')) throw new Error('Browser checks require a dedicated _test database.');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-browser-'));
  const config = loadConfig({ DATABASE_URL: connection, SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
    MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), DB_SSL: 'false', UPLOAD_DIRECTORY: directory });
  const db = createDatabase(config);
  let server, store;
  const report = [];
  await fs.mkdir(path.join(__dirname, '../artifacts/crm-qa'), { recursive: true });
  try {
    await db.migrate.latest();
    await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
    await seed(db);
    const runtime = createApp({ config, db }); store = runtime.sessionStore;
    server = await new Promise(resolve => { const running = runtime.app.listen(0, '127.0.0.1', () => resolve(running)); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const profile of [{ name: 'desktop', engine: chromium, options: { viewport: { width: 1440, height: 1000 } } },
      { name: 'iphone-webkit', engine: webkit, options: devices['iPhone 13'] }]) {
      const secret = newMfaSecret(), password = crypto.randomBytes(24).toString('hex');
      const user = { id: crypto.randomUUID(), display_name: 'Synthetic ' + profile.name + ' admin', role: 'admin',
        email: crypto.randomUUID() + '@example.test', password_hash: await hashPassword(password), mfa_secret: encrypt(secret, config.encryptionKey) };
      await db('staff_users').insert(user);
      const browser = await profile.engine.launch(profile.name === 'desktop' ? { args: ['--remote-debugging-port=9222'] } : {});
      const context = await browser.newContext({ ...profile.options, baseURL: origin });
      const page = await context.newPage();
      const pageErrors = []; page.on('pageerror', error => pageErrors.push(error.message));
      try {
        await page.goto('/login');
        await page.getByLabel('Email', { exact: true }).fill(user.email);
        await page.getByLabel('Password', { exact: true }).fill(password);
        await page.getByRole('button', { name: 'Continue' }).click();
        await page.getByLabel('Authenticator code').fill(totp(user.email, secret).generate());
        await page.getByRole('button', { name: 'Verify & sign in' }).click();
        await page.getByRole('navigation', { name: 'Staff sections', exact: true }).getByRole('link', { name: 'Donors & Partners', exact: true }).click();
        // The table is the default view; the drag-and-drop board is one click away.
        await page.waitForURL('**/admin/contacts'); await page.goto('/admin/contacts?view=board');
        await page.locator('#crm-board-region[data-ready="true"]').waitFor();
        await page.getByRole('link', { name: 'New contact', exact: true }).click();
        const leadEmail = crypto.randomUUID() + '@example.test', company = 'Synthetic ' + profile.name + ' partner';
        await page.getByLabel('Name', { exact: true }).fill('Synthetic ' + profile.name + ' lead');
        await page.getByLabel('Primary email', { exact: true }).fill(leadEmail);
        await page.getByLabel('Organization', { exact: true }).fill(company);
        await page.getByLabel('Country', { exact: true }).fill('Solomon Islands');
        await page.getByLabel('Owner', { exact: true }).selectOption(user.id);
        await page.getByRole('button', { name: 'Save contact', exact: true }).click();
        await page.getByRole('link', { name: 'Edit contact', exact: true }).waitFor();
        const contact = await db('contacts').where({ email: leadEmail }).first();
        assert.ok(contact); assert.equal(contact.owner_id, user.id);
        await page.locator('[data-open-contact-panel="add-note"]').click();
        await page.getByLabel('Add a staff note',{exact:true}).fill('Synthetic browser note');
        await page.locator('#add-note').getByRole('button', { name: 'Add note', exact: true }).click();
        await page.getByText('Synthetic browser note', { exact: true }).waitFor();
        await page.screenshot({ path: 'artifacts/crm-qa/' + profile.name + '-detail.png', fullPage: true });
        await page.getByRole('navigation', { name: 'Staff sections', exact: true }).getByRole('link', { name: 'Donors & Partners', exact: true }).click();
        // The table is the default view; the drag-and-drop board is one click away.
        await page.waitForURL('**/admin/contacts'); await page.goto('/admin/contacts?view=board');
        await page.locator('#crm-board-region[data-ready="true"]').waitFor();
        const openActions=async locator=>{const expansion=locator.locator('.crm-card-expansion');if(await expansion.count()&&await expansion.getAttribute('open')===null)await expansion.locator(':scope > summary').press('Enter');const details=locator.locator('.crm-card-actions');if(await details.count()&&await details.getAttribute('open')===null)await details.locator('summary').press('Enter');};
        const card = () => page.locator('.crm-card[data-contact-id="' + contact.id + '"]');
        if (profile.name === 'desktop') {
          await card().dragTo(page.locator('.crm-column[data-stage="Contacted"]'));
          await page.locator('#crm-feedback').filter({ hasText: 'Contact moved to Contacted.' }).waitFor();
        }
        // Keyboard-only stage movement is also the touch-friendly form fallback.
        await openActions(card());await card().getByLabel('Move to').focus();
        await page.keyboard.press('ArrowDown');
        await card().getByRole('button', { name: 'Move' }).focus(); await page.keyboard.press('Enter');
        const movedStatus = profile.name === 'desktop' ? 'In conversation' : 'Contacted';
        await page.locator('#crm-feedback').filter({ hasText: 'Contact moved to ' + movedStatus + '.' }).waitFor();
        assert.equal((await db('contacts').where({ id: contact.id }).first()).status, movedStatus);
        const routePattern = '**/api/crm/contacts/*/stage';
        await context.route(routePattern, route => route.abort('failed'));
        await openActions(card()); await card().getByLabel('Move to').selectOption('Closed');
        await card().getByRole('button', { name: 'Move' }).click();
        await page.locator('#crm-error:not([hidden])').waitFor();
        assert.equal(await card().getAttribute('data-status'), movedStatus);
        await context.unroute(routePattern);
        const second = await context.newPage(); await second.goto('/admin/contacts?view=board');
        await second.locator('#crm-board-region[data-ready="true"]').waitFor();
        const secondCard = second.locator('.crm-card[data-contact-id="' + contact.id + '"]');
        await openActions(secondCard);await secondCard.getByLabel('Move to').selectOption('Closed'); await secondCard.getByRole('button', { name: 'Move' }).click();
        await second.locator('#crm-feedback').filter({ hasText: 'Contact moved to Closed.' }).waitFor();
        await card().getByLabel('Move to').selectOption('New'); await card().getByRole('button', { name: 'Move' }).click();
        await page.locator('#crm-error').filter({ hasText: 'another session' }).waitFor();
        assert.equal(await card().getAttribute('data-status'), 'Closed');
        await second.close();
        await page.reload(); await card().waitFor();
        assert.equal(await card().getAttribute('data-status'), 'Closed');
        await card().scrollIntoViewIfNeeded();
        if (profile.name === 'iphone-webkit') {
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Only the board should scroll horizontally, not the page.');
        }
        await page.screenshot({ path: 'artifacts/crm-qa/' + profile.name + '-board.png', fullPage: true });
        if (profile.name === 'desktop') {
          const lighthouse = (await import('lighthouse')).default;
          const cookies = await context.cookies();
          const result = await lighthouse(origin + '/admin/contacts?view=board', { port: 9222, onlyCategories: ['accessibility'],
            output: 'json', logLevel: 'error', disableStorageReset: true,
            extraHeaders: { Cookie: cookies.map(cookie => cookie.name + '=' + cookie.value).join('; ') } });
          const lhr = result.lhr;
          assert.ok(lhr.finalDisplayedUrl.includes('/admin/contacts'), 'Lighthouse must audit the authenticated board, not the login page.');
          delete lhr.configSettings.extraHeaders;
          await fs.writeFile('artifacts/crm-qa/lighthouse-accessibility.json', JSON.stringify(lhr, null, 2));
          report.push({ check: 'authenticated CRM Lighthouse accessibility', score: Math.round(lhr.categories.accessibility.score * 100) });
          assert.ok(lhr.categories.accessibility.score >= 0.9, 'CRM Lighthouse accessibility must be at least 90.');
        }
        await page.goto('/admin/contacts/' + contact.id);
        page.once('dialog',dialog=>dialog.accept()); await page.getByRole('button', { name: 'Archive contact', exact: true }).click();
        await page.getByRole('heading', { name: 'Archived record', exact: true }).waitFor();
        const publicPage = await context.request.get('/contact');
        const token = (await publicPage.text()).match(/name="_csrf" value="([a-f0-9]+)"/)[1];
        const inquiry = await context.request.post('/inquiries', { form: { _csrf: token, name: 'Synthetic new inquiry', email: leadEmail,
          country: 'Solomon Islands', type: 'business', message: 'Synthetic reopen inquiry.', consent: 'yes', pillars: 'education', support_types: 'expertise', source_page: '/contact' } });
        assert.ok(inquiry.ok());
        const reopened = await db('contacts').where({ id: contact.id }).first();
        assert.equal(reopened.status, 'New'); assert.equal(reopened.archived_at, null); assert.equal(reopened.owner_id, user.id);
        await page.reload();
        page.once('dialog',dialog=>dialog.accept()); await page.getByRole('button', { name: 'Archive contact', exact: true }).click();
        await page.getByRole('link', { name: 'Review permanent deletion' }).click();
        await page.locator('input[name="confirm_email"]').fill(leadEmail);
        await page.getByRole('button', { name: 'Permanently delete contact and history' }).click();
        await page.waitForURL(url => url.pathname === '/admin/contacts' && url.searchParams.get('archive') === 'archived');
        assert.equal((await db('contacts').where({ id: contact.id })).length, 0);
        assert.deepEqual(pageErrors, []);
        report.push({ profile: profile.name, passed: ['MFA login', 'create', 'notes', 'stage movement', 'failed request', 'stale session', 'refresh persistence', 'archive/reopen', 'confirmed deletion'] });
      } catch (error) {
        await fs.writeFile('artifacts/crm-qa/' + profile.name + '-layout.json', JSON.stringify(await page.evaluate(() => ({viewport:innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth,board:{client:document.querySelector('.crm-board')?.clientWidth,scroll:document.querySelector('.crm-board')?.scrollWidth,left:document.querySelector('.crm-board')?.scrollLeft},offenders:[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+2&&!el.closest('.crm-board')).map(el=>({tag:el.tagName,class:el.className,right:el.getBoundingClientRect().right,width:el.getBoundingClientRect().width})).slice(0,12)})),null,2)).catch(()=>{});
        await page.screenshot({ path: 'artifacts/crm-qa/' + profile.name + '-failure.png', fullPage: true }).catch(() => {});
        throw error;
      } finally { await browser.close(); }
    }
  } finally {
    await fs.writeFile('artifacts/crm-qa/results.json', JSON.stringify(report, null, 2));
    if (server) await new Promise(resolve => server.close(resolve));
    await store?.close(); await db.destroy(); await fs.rm(directory, { recursive: true, force: true });
  }
  console.log(JSON.stringify(report));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
