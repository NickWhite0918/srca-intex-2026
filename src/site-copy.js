// Page wording: every piece of fixed text in the public views is written as t('page.key', 'Default text').
// This module finds those calls when the app starts and turns each page's wording into one editable
// section ("<Page> · all wording") in /admin/content. Staff edits are applied by res.locals.t; text nobody
// has edited keeps its default. Adding wording to a view with t() makes it editable automatically.
const fs = require('node:fs');
const path = require('node:path');

const PAGES = {
  home: ['Home', '/'], about: ['About', '/about'], work: ['Our work', '/our-work'], initiatives: ['Focus-area pages', '/our-work/education'],
  impact: ['Impact', '/impact-map'], businesses: ['Businesses', '/businesses'], initiative: ['Business and project pages', '/businesses'],
  pitch: ['Pitch form', '/businesses/pitch'], 'pitch-thanks': ['Pitch received page', '/businesses/pitch/thank-you'],
  involved: ['Get involved', '/get-involved'], contact: ['Contact form', '/contact'], 'thank-you': ['Inquiry received page', '/contact/thank-you'],
  accountability: ['Accountability', '/accountability'], stories: ['Stories list', '/stories'], story: ['Story pages', '/stories'],
  'ui-field-corrections':['Field corrections','/field/corrections'],
  'donate-thanks': ['Gift thank-you page', '/donate/thank-you'], shared: ['Shared footer and panels', '/'],
};

const CALL = /\b(?:t|ui)\('([a-z0-9-]+)\.([a-z0-9-]+)',\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\)/g;
const ADMIN_PATHS = { 'database-recovery':'/admin/database-recovery', dashboard:'/admin', contacts:'/admin/contacts', review:'/admin/review', team:'/admin/team', guide:'/admin/help', help:'/admin/help', settings:'/admin/settings', handoff:'/admin/handoff', content:'/admin/content', pitches:'/admin/pitches' };
const WORKSPACE_WORDS = { overview:'Overview', relationships:'Donors & Partners', review:'Review', field:'Field app ↗', pitches:'Business pitches', content:'Site content', team:'Team', help:'Help', settings:'Settings' };
PAGES.workspace = ['Staff navigation', '/admin'];
const adminOnly = page => page.startsWith('ui-admin-') || page === 'ui-partials-admin-navigation' || page === 'workspace';

function scan(directory) {
  const files = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (entry.name.endsWith('.ejs')) files.push(full);
  });
  walk(directory);
  const byPage = {};
  const seen = new Set();
  for (const file of files.sort()) {
    for (const [, page, name, literal] of fs.readFileSync(file, 'utf8').matchAll(CALL)) {
      const key = `${page}.${name}`;
      if (!PAGES[page] && page.startsWith('ui-')) {
        const relative = path.relative(directory, file).replaceAll('\\','/').replace(/\.ejs$/, '');
        const name = relative.split('/').at(-1), admin = adminOnly(page);
        PAGES[page] = [`${admin?'Admin':'Site'} · ${relative.replaceAll('/',' · ').replaceAll('-',' ')}`, admin ? ADMIN_PATHS[name] || '/admin/content' : '/' + (name==='home'?'':name)];
      }
      if (seen.has(key) || !PAGES[page]) continue;
      seen.add(key);
      const text = literal[0] === '"' ? JSON.parse(literal) : literal.slice(1,-1).replace(/\\(.)/g, '$1');
      (byPage[page] ||= []).push({ key, text });
    }
  }
  byPage.workspace = Object.entries(WORKSPACE_WORDS).map(([name,text])=>({key:'workspace.'+name,text}));
  return byPage;
}

// Builds section definitions in the shape src/site-sections.js uses. Field names are derived from keys.
function wordingSections(directory = path.join(__dirname, '../views')) {
  const byPage = scan(directory);
  return Object.entries(PAGES).filter(([page]) => byPage[page]).map(([page, [label, publicPath]]) => {
    const names = new Set();
    const fields = byPage[page].map(({ key, text }) => {
      let name = key.slice(page.length + 1).replace(/-/g, '_').slice(0, 36) || 'text';
      for (let n = 2; names.has(name); n += 1) name = `${name.slice(0, 33)}_${n}`;
      names.add(name);
      const preview = text.length > 60 ? `${text.slice(0, 57)}…` : text;
      return { name, copyKey: key, label: `“${preview}”`, max: Math.min(1000, Math.max(80, text.length * 3)), long: text.length > 70, default: text };
    });
    return [`copy-${page}`, adminOnly(page)?'Admin wording':'Page wording', `${label} · all wording`, publicPath, fields, {adminOnly:adminOnly(page)}];
  });
}

module.exports = { wordingSections, PAGES };
