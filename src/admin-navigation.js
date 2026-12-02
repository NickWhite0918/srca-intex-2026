const { can } = require('./access');

// Navigation is a projection of existing permissions, never an authorization grant.
const within = (path, prefix) => path === prefix || path.startsWith(prefix + '/');
const CONTENT_SECTIONS = ['pages', 'photos', 'businesses', 'stories'];
function contentSection(value) { return CONTENT_SECTIONS.includes(value) ? value : 'pages'; }
const COMMUNICATION_SECTIONS = ['templates', 'delivery', 'settings', 'handoff'];
function communicationSection(value) { return COMMUNICATION_SECTIONS.includes(value) ? value : 'templates'; }

function navigation(user, path, query = {}, contentKind) {
  const admin = user?.role === 'admin';
  const contentTab = contentKind ? ({ page: 'pages', photo: 'photos', business: 'businesses', story: 'stories' })[contentKind] :
    path === '/admin/content' ? contentSection(query.section) :
      /\/content\/photo(?:-original)?\//.test(path) ? 'photos' :
        path.includes('/content/business/') ? 'businesses' : path.includes('/content/stories') ? 'stories' : null;
  const commTab = path.startsWith('/admin/communications/templates/') ? 'templates' :
    path.endsWith('/settings') ? 'settings' : path.includes('/notifications/') ? 'delivery' : communicationSection(query.section);
  const tab = (label, href, permission, active) => ({ label, href, visible: permission === 'admin' ? admin : can(user, permission), active });
  const crmLink = view => '/admin/contacts?' + new URLSearchParams(Object.fromEntries(
    Object.entries({ ...query, view, page: '1' }).filter(([key, value]) => ['q', 'type', 'status', 'pillar', 'owner', 'archive', 'view', 'page'].includes(key) && typeof value === 'string')
  ));
  const groups = [
    { label: 'CRM & relationships', tabs: [
      tab('Pipeline', crmLink('board'), 'crm.view', within(path, '/admin/contacts') && query.view !== 'list'),
      tab('All contacts', crmLink('list'), 'crm.view', path === '/admin/contacts' && query.view === 'list'),
      tab('Donors & partners', '/admin/donors', 'donors.view', within(path, '/admin/donors')),
      tab('Donations', '/admin/donations', 'donations.view', within(path, '/admin/donations')),
    ] },
    { label: 'Field operations', tabs: [
      tab('All entries', '/admin/entries', 'field.view', within(path, '/admin/entries') && !['pending', 'approved', 'rejected'].includes(query.status)),
      ...[['Pending review', 'pending'], ['Approved', 'approved'], ['Rejected', 'rejected']].map(([label, status]) =>
        tab(label, '/admin/entries?status=' + status, 'field.view', path === '/admin/entries' && query.status === status)),
      tab('Sync conflicts', '/admin/conflicts', 'field.conflicts', within(path, '/admin/conflicts')),
      tab('Open field app ↗', '/field/', 'field.view', false),
    ] },
    { label: 'Business pitches', tabs: [tab('Pitches', '/admin/pitches', 'pitches.view', within(path, '/admin/pitches'))] },
    { label: 'Site content', tabs: CONTENT_SECTIONS.map(section => tab(
      ({ pages: 'Pages', photos: 'Photos', businesses: 'Businesses', stories: 'Stories' })[section],
      '/admin/content?section=' + section, 'content.view', within(path, '/admin/content') && contentTab === section
    )), active: within(path, '/admin/content') },
    { label: 'Communications', tabs: [
      tab('Message templates', '/admin/communications?section=templates', 'admin', within(path, '/admin/communications') && commTab === 'templates'),
      tab('Alert delivery', '/admin/communications?section=delivery', 'admin', within(path, '/admin/communications') && commTab === 'delivery'),
      tab('Lead team Slack', '/admin/team-chat', 'crm.contact', within(path, '/admin/team-chat')),
    ] },
    { label: 'Team & access', tabs: [
      tab('People', '/admin/staff', 'admin', within(path, '/admin/staff') && query.section !== 'invitations' && !within(path, '/admin/staff/invitations')),
      tab('Invitations', '/admin/staff?section=invitations', 'admin', within(path, '/admin/staff') && (query.section === 'invitations' || within(path, '/admin/staff/invitations'))),
      tab('Roles & access', '/admin/roles', 'admin', within(path, '/admin/roles')),
    ] },
    { label: 'Settings & activity', tabs: [
      tab('Connections & defaults', '/admin/communications?section=settings', 'admin', within(path, '/admin/communications') && commTab === 'settings'),
      tab('Audit history', '/admin/audit', 'admin', within(path, '/admin/audit')),
      tab('Handoff', '/admin/communications?section=handoff', 'admin', within(path, '/admin/communications') && commTab === 'handoff'),
    ] },
    { label: 'Team resources', tabs: [tab('Project resources', '/admin/roadmap', 'roadmap.view', within(path, '/admin/roadmap'))] },
  ].map(group => ({ ...group, tabs: group.tabs.filter(item => item.visible) })).filter(group => group.tabs.length);
  for (const group of groups) {
    group.active = group.active || group.tabs.some(item => item.active);
    group.href = group.tabs[0].href;
  }
  return { groups, current: groups.find(group => group.active) || null };
}
module.exports = { navigation, contentSection, communicationSection };
