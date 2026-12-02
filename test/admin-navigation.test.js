const { test } = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const path = require('node:path');
const { navigation } = require('../src/admin-navigation');
const { CATALOG, PRESETS, can } = require('../src/access');

test('group entry links and every rendered tab respect existing preset and individual permissions', async () => {
  const users = [null, ...Object.entries(PRESETS).map(([role, preset]) => ({ role, permissions: preset.permissions })),
    ...Object.keys(CATALOG).map(key => ({ role: 'custom', permissions: { [key]: true } })),
    { role: 'custom', permissions: {} }];
  for (const user of users) {
    const nav = navigation(user, '/admin');
    for (const group of nav.groups) {
      assert.ok(group.tabs.length);
      assert.equal(group.href, group.tabs[0].href);
      for (const tab of group.tabs) {
        const url = new URL(tab.href, 'https://example.test');
        const permission = url.pathname === '/admin/contacts' ? 'crm.view' :
          url.pathname === '/admin/donors' ? 'donors.view' : url.pathname === '/admin/donations' ? 'donations.view' :
            url.pathname === '/admin/entries' || url.pathname === '/field/' ? 'field.view' :
              url.pathname === '/admin/conflicts' ? 'field.conflicts' : url.pathname === '/admin/content' ? 'content.view' :
                url.pathname === '/admin/pitches' ? 'pitches.view' : url.pathname === '/admin/team-chat' ? 'crm.contact' :
                  url.pathname === '/admin/roadmap' ? 'roadmap.view' : 'admin';
        assert.equal(permission === 'admin' ? user?.role === 'admin' : can(user, permission), true, tab.href);
      }
    }
    if (user) {
      for (const [url, label, permitted] of [['/admin/team-chat', 'Lead team Slack', can(user, 'crm.contact')], ['/admin/roles', 'Roles &amp; access', user.role === 'admin']]) {
        const html = await ejs.renderFile(path.join(__dirname, '../views/partials/admin-navigation.ejs'), {
          adminNavigation: navigation, user, path: url, csrf: 'synthetic', adminQuery: {}, can: key => can(user, key), rolePreview: null,
        });
        assert.equal(html.includes(label), permitted);
      }
    }
  }
});

test('active section follows content, staff, CRM filters and communication postback contexts', () => {
  const user = { role: 'admin' };
  const active = (url, kind) => { const u = new URL(url, 'https://example.test'); const nav = navigation(user, u.pathname, Object.fromEntries(u.searchParams), kind); return [nav.current?.label, nav.current?.tabs.find(t => t.active)?.label]; };
  assert.deepEqual(active('/admin/contacts?view=list&q=Lee&owner=unassigned'), ['CRM & relationships', 'All contacts']);
  const crm = navigation(user, '/admin/contacts', { view: 'board', q: 'Lee & Co', archive: 'archived', owner: 'unassigned' });
  assert.match(crm.current.tabs[1].href, /q=Lee\+%26\+Co/);
  assert.match(crm.current.tabs[1].href, /archive=archived/);
  assert.deepEqual(active('/admin/content?section=stories'), ['Site content', 'Stories']);
  assert.deepEqual(active('/admin/content/synthetic', 'photo'), ['Site content', 'Photos']);
  assert.deepEqual(active('/admin/entries?status=pending'), ['Field operations', 'Pending review']);
  assert.deepEqual(active('/admin/staff?section=invitations'), ['Team & access', 'Invitations']);
  assert.deepEqual(active('/admin/staff/invitations/synthetic/replace'), ['Team & access', 'Invitations']);
  assert.deepEqual(active('/admin/communications?section=settings'), ['Settings & activity', 'Connections & defaults']);
  assert.deepEqual(active('/admin/communications/settings'), ['Settings & activity', 'Connections & defaults']);
  assert.deepEqual(active('/admin/communications/templates/donor'), ['Communications', 'Message templates']);
  assert.deepEqual(active('/admin/communications/notifications/synthetic/retry'), ['Communications', 'Alert delivery']);
});
