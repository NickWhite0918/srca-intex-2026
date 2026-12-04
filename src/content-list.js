// The content index is one bounded table; publication rules remain in publishing.js.
const { pageFrom } = require('./crm');
const v = require('./validation');
const STATUS_LABELS = { unmodified: 'Not edited', draft: 'Draft', in_review: 'In review', published: 'Published', unpublished: 'Not published' };
function describe(item) {
  if (!item) return { status: 'unmodified', label: STATUS_LABELS.unmodified, note: 'Original content' };
  const latest = item.latest;
  const waiting = latest && latest.number !== item.published_number && ['draft', 'in_review'].includes(latest.state);
  const status = waiting ? latest.state : item.published_number ? 'published' : 'unpublished';
  return { status, label: STATUS_LABELS[status], note: waiting ? `Version ${latest.number} · ${item.published_number ? 'version '+item.published_number+' is live' : 'not live'}` : item.published_number ? `Version ${item.published_number} is live` : 'No public version' };
}
function contentList(data, section, query = {}) {
  const q = v.text(query.q || '', 'search', 200, false);
  const status = query.state ? v.choice(query.state, Object.keys(STATUS_LABELS), 'publication status') : '';
  const sitePage = v.text(query.site_page || '', 'page filter', 200, false);
  const page = pageFrom(query.page), size = 25;
  const rows = section === 'pages' ? data.pages.map(p => ({ label: p.label, group: p.group, item: p.item, href: p.item ? '/admin/content/'+p.item.id : '/admin/content/page/'+p.key+'/edit', publicPath: p.path })) :
    section === 'photos' ? data.photos.map(p => ({ label: p.label, group: 'Page photo', item: p.item, href: p.item ? '/admin/content/'+p.item.id : '/admin/content/photo/'+p.key+'/edit', publicPath: p.path, photo: p.file })) :
    section === 'businesses' ? data.businesses.map(b => ({ label: b.name, group: b.active ? 'Business' : 'Inactive business', item: b.item, href: b.item ? '/admin/content/'+b.item.id : '/admin/content/business/'+b.slug+'/edit', publicPath: '/initiatives/'+b.slug })) :
    data.stories.map(s => ({ label: s.label, group: 'Story', item: s, href: '/admin/content/'+s.id, publicPath: null }));
  const pageOptions = [...new Set(rows.map(r => r.publicPath).filter(Boolean))].sort();
  const matches = rows.map(row => ({ ...row, state: describe(row.item) })).filter(row =>
    (!q || [row.label, row.group, row.publicPath].some(x => String(x || '').toLowerCase().includes(q.toLowerCase()))) &&
    (!status || row.state.status === status) && (!sitePage || row.publicPath === sitePage));
  return { q, publicationState: status, sitePage, pageOptions, statusLabels: STATUS_LABELS, contentRows: matches.slice((page-1)*size, page*size), contentTotal: matches.length, contentPage: page, contentHasMore: page*size < matches.length,
    contentQuery: changes => '/admin/content?'+new URLSearchParams({ section, q, state: status, site_page: sitePage, ...changes }) };
}
module.exports = { contentList, describe };
