const { can } = require('./access');
const within = (path, prefix) => path === prefix || path.startsWith(prefix + '/');
const CONTENT_SECTIONS = ['pages', 'photos', 'businesses', 'stories'];
function contentSection(value) { return CONTENT_SECTIONS.includes(value) ? value : 'pages'; }
function communicationSection(value) { return ['templates', 'delivery', 'settings', 'handoff'].includes(value) ? value : 'templates'; }
function navigation(user, path, query = {}) {
  const admin = user?.role === 'admin', any = (...keys) => keys.some(key => can(user, key));
  const pages = [
    ['Donors & Partners', '/admin/contacts', any('crm.view', 'donors.view', 'donations.view'), ['/admin/contacts', '/admin/donors', '/admin/donations', '/admin/updates', '/admin/university', '/admin/triage']],
    ['Review', '/admin/review', any('field.view', 'field.conflicts'), ['/admin/review', '/admin/entries', '/admin/conflicts']],
    ['Field app ↗', '/field/', can(user, 'field.view'), ['/field']],
    ['Business pitches', '/admin/pitches', can(user, 'pitches.view'), ['/admin/pitches']],
    ['Site content', '/admin/content', can(user, 'content.view'), ['/admin/content', '/admin/projects']],
    ['Team', '/admin/team', admin || can(user, 'crm.contact'), ['/admin/team', '/admin/staff', '/admin/roles', '/admin/team-chat']],
    ['Help', '/admin/help', admin || can(user, 'roadmap.view'), ['/admin/help', '/admin/guide', '/admin/roadmap']],
    ['Settings', '/admin/settings', any('content.edit', 'roadmap.view'), ['/admin/settings', '/admin/handoff', '/admin/audit', '/admin/communications']],
  ].filter(([, , visible]) => visible).map(([label, href, , prefixes]) => ({ label, href, tabs: [], active: prefixes.some(prefix => within(path, prefix)) }));
  if (within(path, '/admin/communications/templates') || (path === '/admin/communications' && communicationSection(query.section) === 'templates')) {
    for (const page of pages) page.active = page.href === '/admin/contacts';
  }
  return { groups: pages, current: pages.find(page => page.active) || null };
}
module.exports = { navigation, contentSection, communicationSection };
