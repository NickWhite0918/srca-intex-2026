// Focused checks of the standalone portfolio; no credentials, AWS or database.
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium, webkit, devices } = require('playwright');
async function main() {
  const app = express();
  app.use((req, res, next) => { res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src https://www.openstreetmap.org; form-action 'none'; base-uri 'self'; object-src 'none'"); next(); });
  app.use(express.static(path.join(__dirname, '../artifacts/portfolio')));
  const server = await new Promise(resolve => { const running = app.listen(0, '127.0.0.1', () => resolve(running)); });
  try {
    for (const [name, engine, options] of [['desktop', chromium, { viewport: { width: 1366, height: 900 } }], ['iphone', webkit, devices['iPhone 13']]]) {
      const browser = await engine.launch();
      try {
        const context = await browser.newContext(options);
        const page = await context.newPage();
        const errors = []; page.on('pageerror', error => errors.push(error.message));
        const origin = 'http://127.0.0.1:' + server.address().port;
        await page.goto(origin);
        assert.equal(await page.locator('.portfolio-notice').count(), 1);
        const css = await page.locator('head link[href="/demo.css"]').count(); assert.equal(css, 1);
        await page.goto(origin + '/contact');
        const posted = []; page.on('request', req => { if (req.method() === 'POST') posted.push(req.url()); });
        // Submit capture guards the original public form even if it is triggered by another script.
        await page.locator('form').first().evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
        await page.getByRole('status').filter({ hasText: 'Nothing was sent' }).waitFor(); assert.equal(posted.length, 0);
        await page.goto(origin + '/admin/contacts');
        const first = page.locator('[data-stage="sample-0"]');
        await first.locator('..').locator('..').locator('summary').click();
        await first.selectOption('Contacted');
        await page.reload();
        assert.equal(await page.locator('[data-stage="sample-0"]').inputValue(), 'Contacted');
        await page.goto(origin + '/admin/contacts?id=sample-0');
        await page.locator('textarea[name="text"]').fill('Portfolio follow-up');
        await page.locator('input[name="response"]').check();
        await page.getByRole('button', { name: 'Save activity' }).click();
        await page.getByRole('heading', { name: 'Activity · 1 responses' }).waitFor();
        await page.goto(origin + '/admin/team'); await page.locator('[data-role]').selectOption('Viewer');
        await page.goto(origin + '/admin/contacts?id=sample-0'); assert.equal(await page.locator('[data-stage]').isDisabled(), true);
        await page.goto(origin + '/admin/team'); await page.locator('[data-role]').selectOption('Admin');
        await page.goto(origin + '/field');
        await page.locator('[name="summary"]').fill('Fictional portfolio visit');
        await page.locator('[name="people"]').fill('12'); await page.locator('[name="hours"]').fill('3');
        await page.getByRole('button', { name: 'Save on this device' }).click();
        await page.getByRole('link', { name: 'Fictional portfolio visit' }).waitFor();
        await page.reload(); await page.getByRole('link', { name: 'Fictional portfolio visit' }).click();
        await page.getByRole('heading', { name: 'Fictional portfolio visit' }).waitFor();
        await page.goto(origin + '/field'); await page.getByRole('button', { name: 'Simulate sync to Review' }).click();
        await page.goto(origin + '/admin/review'); await page.getByRole('link', { name: 'Fictional portfolio visit' }).click();
        await page.locator('select[name="status"]').selectOption('Approved'); await page.getByRole('button', { name: 'Save sample review' }).click();
        await page.getByRole('status').filter({ hasText: 'Sample review saved' }).waitFor();
        await page.goto(origin + '/admin/content'); await page.locator('summary').first().click();
        await page.locator('[data-content="0"] textarea').fill('A portfolio headline'); await page.locator('[data-content="0"] button').click();
        await page.goto(origin); await page.getByRole('heading', { name: 'A portfolio headline' }).waitFor();
        assert.deepEqual(errors, []);
        await context.close(); console.log(name + ': public form isolation, CRM changes/responses, read-only preview, field queue/review and content preview passed.');
      } finally { await browser.close(); }
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
