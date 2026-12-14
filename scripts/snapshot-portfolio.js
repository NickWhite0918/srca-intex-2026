// Optional refresh of public HTML from a LOCAL synthetic database. Deploys use build-portfolio.js only.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const request = require('supertest');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createApp } = require('../src/app');

async function main() {
  const url = new URL(process.env.PORTFOLIO_DATABASE_URL || '');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.pathname.endsWith('_test')) throw Error('Use a dedicated LOCAL synthetic _test database.');
  const config = loadConfig({ DATABASE_URL: url.href, SESSION_SECRET: crypto.randomBytes(32).toString('hex'), MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), DB_SSL: 'false' });
  const db = createDatabase(config);
  let runtime;
  try {
    await db.migrate.latest();
    await require('../db/seed').seed(db);
    // All profiles remain explicitly illustrative; no production database or uploaded files are read.
    runtime = createApp({ config, db, external: { rate: async () => null, weather: async () => null } });
    const routes = ['/', '/about', '/stories', '/our-work', '/businesses', '/impact-map', '/accountability', '/get-involved', '/contact', '/contact?type=donor', '/contact?type=business', '/contact?type=university', '/contact?type=volunteer', '/businesses/pitch', '/privacy', '/terms', '/cookies', '/university-projects', '/our-work/education', '/our-work/basic-needs', '/our-work/job-creation'];
    const locations = new Map(routes.map(route => [route, route === '/' ? '/' : route.includes('?') ? '/contact-' + new URL(route, config.origin).searchParams.get('type') : route]));
    const aliases = { '/our-work?view=businesses': '/businesses', '/about?view=stories': '/stories', '/impact-map?view=accountability': '/accountability' };
    const output = path.join(__dirname, '../portfolio/pages');
    for (const route of routes) {
      const res = await request(runtime.app).get(route);
      if (res.status !== 200) throw Error('Snapshot failed: ' + route + ' (' + res.status + ')');
      let html = res.text.replace('<head>', '<head><link rel="stylesheet" href="/demo.css"><script src="/demo.js" defer></script>');
      // Static hosting serves shared CSS without copying it into every checked-in page.
      for (const name of ['site.css', 'giving.css']) {
        const css = await fs.readFile(path.join(__dirname, '../public', name), 'utf8');
        html = html.replace('<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>', '<link rel="stylesheet" href="/assets/' + name + '">');
      }
      html = html.replace(/href="(\/[^"#]*)"/g, (match, href) => {
        const decoded = href.replaceAll('&amp;', '&');
        if (decoded.startsWith('/assets/') || decoded === '/demo.css') return match;
        const url = new URL(decoded, config.origin);
        const target = aliases[decoded] || locations.get(decoded) || (url.pathname === '/contact' ? '/contact' : locations.get(url.pathname));
        return 'href="' + (target || '/demo') + '"';
      });
      const directory = path.join(output, locations.get(route));
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, 'index.html'), html);
    }
    console.log('Exported ' + routes.length + ' public pages from synthetic local data.');
  } finally { await runtime?.sessionStore.close(); await db.destroy(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
