const { test } = require('node:test');
const assert = require('node:assert/strict');
const { navigation } = require('../src/admin-navigation');
const { CATALOG, PRESETS, can } = require('../src/access');

test('compact navigation only offers work pages permitted by existing roles and personal exceptions', () => {
  const users = [null, ...Object.entries(PRESETS).map(([role, preset]) => ({ role, permissions: preset.permissions })),
    ...Object.keys(CATALOG).map(key => ({ role: 'custom', permissions: { [key]: true } })), { role: 'custom', permissions: {} }];
  for (const user of users) {
    const pages = navigation(user, '/admin').groups;
    const permitted = href => {
      if(href==='/admin/contacts')return ['crm.view','donors.view','donations.view'].some(key=>can(user,key));
      if(href==='/admin/review')return ['field.view','field.conflicts'].some(key=>can(user,key));
      if(href==='/field/')return can(user,'field.view');
      if(href==='/admin/pitches')return can(user,'pitches.view');
      if(href==='/admin/content')return can(user,'content.view');
      if(href==='/admin/team')return can(user,'crm.contact');
      if(href==='/admin/help')return can(user,'roadmap.view');
      if(href==='/admin/settings')return can(user,'content.edit')||can(user,'roadmap.view');
      throw Error('Unexpected page '+href);
    };
    for(const page of pages){assert.ok(permitted(page.href),page.href);assert.deepEqual(page.tabs,[]);}
    for(const href of ['/admin/contacts','/admin/review','/field/','/admin/pitches','/admin/content','/admin/team','/admin/help','/admin/settings'])
      assert.equal(pages.some(page=>page.href===href),Boolean(permitted(href)),href);
  }
});

test('legacy deep links and postbacks highlight the consolidated work page', () => {
  const active = url => { const u=new URL(url,'https://example.test');return navigation({role:'admin'},u.pathname,Object.fromEntries(u.searchParams)).current?.label; };
  for(const url of ['/admin/contacts?view=list','/admin/donors','/admin/donations','/admin/communications/templates/donor','/admin/updates/synthetic','/admin/university?tab=projects'])assert.equal(active(url),'Donors & Partners');
  for(const url of ['/admin/review?status=conflict','/admin/entries/synthetic','/admin/conflicts/synthetic'])assert.equal(active(url),'Review');
  for(const url of ['/admin/team','/admin/staff/synthetic/review','/admin/roles/new','/admin/team-chat'])assert.equal(active(url),'Team');
  for(const url of ['/admin/help','/admin/guide','/admin/roadmap'])assert.equal(active(url),'Help');
  for(const url of ['/admin/settings','/admin/audit','/admin/communications/settings'])assert.equal(active(url),'Settings');
  assert.equal(active('/admin/content?section=photos'),'Site content');
  assert.equal(active('/admin/pitches'),'Business pitches');
});
