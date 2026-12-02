// Accessibility audit (docs/ACCESSIBILITY.md): axe-core WCAG 2.0/2.1/2.2 A + AA rules on public pages at desktop and
// phone widths, then staff pages and the field app when admin test credentials are given.
// Usage: BASE_URL=http://localhost:3000 node scripts/a11y-audit.js [creds.json] [out.json]
// creds.json holds a local test admin: {"admin":{"email","password","secret"}}. Never use a real staff account.
const root = require('node:path').join(__dirname, '..');
const creds = process.argv[2] ? require(require('node:path').resolve(process.argv[2])) : null, out = process.argv[3] || 'a11y-results.json';
const { chromium } = require(root + '/node_modules/playwright');
const { totp } = require(root + '/src/security');
const axeSource = require('fs').readFileSync(root + '/node_modules/axe-core/axe.min.js', 'utf8');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PUBLIC = ['/', '/about', '/our-work', '/our-work/education', '/impact-map', '/businesses', '/businesses/pitch', '/accountability', '/get-involved', '/university-projects', '/contact', '/stories', '/privacy', '/terms', '/cookies', '/login'];
const STAFF = ['/admin', '/admin/contacts?view=list', '/admin/contacts', '/admin/review', '/admin/content', '/admin/team', '/admin/donations'];
async function audit(page, url, label, results) {
  const r = await page.goto(BASE + url, { waitUntil: 'networkidle' }).catch(e => null);
  if (!r || r.status() >= 400) { results.push({ label, url, status: r && r.status() }); return; }
  await page.evaluate(() => document.querySelectorAll('[data-appear]').forEach(e => e.classList.add('is-in')));
  await page.waitForTimeout(700);
  await page.addScriptTag({ content: axeSource });
  const res = await page.evaluate(async () => (await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] })).violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 6).map(n => ({ target: n.target.join(' '), summary: n.failureSummary.split('\n').slice(0, 3).join(' | '), html: n.html.slice(0, 180) })), count: v.nodes.length })));
  results.push({ label, url, violations: res });
}
(async () => {
  const b = await chromium.launch({ channel: 'chrome' }); const results = [];
  for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 812 }]]) {
    const p = await b.newPage({ viewport, bypassCSP: true });
    for (const u of PUBLIC) await audit(p, u, name, results);
    await p.close();
  }
  if (!creds) { finish(results); return b.close(); }
  const p = await b.newPage({ viewport: { width: 1280, height: 900 }, bypassCSP: true }); const u = creds.admin;
  await p.goto(BASE + '/login'); await p.getByLabel('Email', { exact: true }).fill(u.email); await p.getByLabel('Password', { exact: true }).fill(u.password); await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByLabel('Authenticator code').fill(totp(u.email, u.secret).generate()); await p.getByRole('button', { name: /Verify|Sign in/ }).click(); await p.waitForURL(/admin/);
  for (const url of STAFF) await audit(p, url, 'staff', results);
  await p.goto(BASE + '/admin/review'); const e2 = await p.evaluate(() => { const a = document.querySelector('a[href^="/admin/entries/"]'); return a && a.getAttribute('href'); });
  if (e2) await audit(p, e2, 'staff', results);
  await p.goto(BASE + '/admin/contacts?view=list'); const c2 = await p.evaluate(() => { const a = [...document.querySelectorAll('a[href^="/admin/contacts/"]')].find(a => /^\/admin\/contacts\/[0-9a-f-]{36}$/.test(a.getAttribute('href'))); return a && a.getAttribute('href'); });
  if (c2) await audit(p, c2, 'staff', results);
  await audit(p, '/field/', 'field', results);
  finish(results); await b.close();
})();
function finish(results) {
  require('fs').writeFileSync(out, JSON.stringify(results, null, 1));
  const summary = {}; for (const r of results) for (const v of r.violations || []) { const k = v.id + ' (' + v.impact + ')'; summary[k] = summary[k] || []; summary[k].push(r.label + ' ' + r.url + ' x' + v.count); }
  console.log('pages', results.length, 'errors', results.filter(r => !r.violations).map(r => r.url + ' ' + r.status));
  console.log(JSON.stringify(summary, null, 1));
  process.exitCode = Object.keys(summary).length ? 1 : 0;
}
