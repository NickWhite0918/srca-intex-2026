const access = require('./access');
const crm = require('./crm');
const relationships = require('./relationships');
const communications = require('./communications');
const staff = require('./staff');
const roles = require('./roles');
const customerMessages=require('./customer-messages');
function anyPermission(...keys) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/login');
    if (!keys.some(key => access.can(req.user, key))) throw access.fail('Your account does not have access to this page.');
    next();
  };
}
async function giving(db, user, query, filters) {
  if (!access.can(user, 'donations.view')) return null;
  const page = crm.pageFrom(query.gift_page), size = 25;
  const base = () => relationships.donationQuery(db, user).whereIn('d.contact_id', crm.filtered(db, filters, user).select('c.id'));
  const [gifts, totals, count] = await Promise.all([
    base().leftJoin('contacts as c', 'c.id', 'd.contact_id').select('d.*', 'c.display_name as contact_name').orderByRaw("CASE WHEN d.frequency = 'monthly' THEN 1 ELSE 0 END").orderBy('d.received_at', 'desc').orderBy('d.id').limit(size).offset((page - 1) * size),
    base().groupBy('livemode').select('livemode', db.raw('count(*)::int as count'), db.raw('coalesce(sum(amount_cents),0)::bigint as cents')),
    base().count('* as n').first(),
  ]);
  return { gifts, totals, page, total: Number(count.n), hasMore: page * size < Number(count.n) };
}
async function donorPage(db, user, query = {}) {
  const filters = crm.filtersFrom(query), view = query.view === 'board' ? 'board' : 'list', canCRM = access.can(user, 'crm.view');
  const [data, staffList, gifts, templates] = await Promise.all([
    canCRM ? (view === 'list' ? crm.contactPage(db, filters, crm.pageFrom(query.page), user) : crm.boardData(db, filters, user)) :
      access.can(user, 'donors.view') ? relationships.donors(db, user, query) : null,
    canCRM ? db('staff_users').where({ active: true }).select('id', 'display_name').orderBy('display_name') : [],
    giving(db, user, query, filters),
    user.role === 'admin' ? db('message_templates').orderBy('type') : [],
  ]);
  const assignStaff = canCRM && access.can(user,'crm.assign') ? await relationships.eligibleStaff(db) : [];
  return { title: 'Donor & Partners', filters, view, canCRM, data, staff: staffList, assignStaff, giving: gifts, templates,
    stages: crm.STAGES, types: require('./validation').types, autoMessages:await customerMessages.page(db,user), pageSize: crm.PAGE_SIZE, error: '', notice: '',
    sortFirst: Object.fromEntries(Object.entries(crm.SORTS).map(([key, sort]) => [key, sort.first])), queryLink: changes => '/admin/contacts?' + new URLSearchParams({ ...filters, view, ...changes }), ...data };
}
async function teamPage(db, user) {
  const isAdmin = user.role === 'admin';
  const slack = access.can(user, 'crm.contact') ? await db('communication_settings').where({ id: 1 }).select('slack_join_url', 'slack_channel_url', 'workspace_label', 'channel_label').first() : null;
  const definitions = isAdmin ? await roles.list(db) : [];
  return { title: 'Team', isAdmin, slack, ...(isAdmin ? await staff.staffList(db) : { staff: [], invitations: [] }),
    roleGroups:roles.grouped(definitions), roles: definitions.map(role => role.slug), roleDefinitions: definitions, deletedRoles: isAdmin ? await roles.list(db, true) : [], catalog: access.CATALOG,
    error: '', notice: '', created: null, resetCreated: null, input: {}, inviteOpen: false };
}
async function guidePage(db, user) {
  const isAdmin = user.role === 'admin';
  return { title: 'Help', isAdmin, ...(isAdmin ? await communications.settingsPage(db) : { settings: null, notifications: [] }),
    events: isAdmin ? await db('audit_events as a').leftJoin('staff_users as u', 'u.id', 'a.actor_id').select('a.*', 'u.display_name as actor').orderBy('a.created_at', 'desc').limit(50) : [], error: '', notice: '' };
}
async function reviewPage(db, user, query = {}) {
  const selected = ['pending', 'approved', 'rejected', 'conflict', 'resolved'].includes(query.status) ? query.status : '';
  if (['conflict', 'resolved'].includes(selected) && !access.can(user, 'field.conflicts')) throw access.fail('Your role cannot view sync conflicts.');
  if (['pending', 'approved', 'rejected'].includes(selected) && !access.can(user, 'field.view')) throw access.fail('Your role cannot view field entries.');
  const parts = [];
  if (access.can(user, 'field.view')) parts.push(access.scopeEntries(db('field_entries as e'), user).join('initiatives as i', 'i.id', 'e.initiative_id').join('staff_users as u', 'u.id', 'e.recorded_by')
    .select('e.id', 'i.name as project', 'e.status', 'e.entry_type', 'e.occurred_on', 'e.created_at as received_at', 'u.display_name as author').select(db.raw("'entry'::text as kind")));
  if (access.can(user, 'field.conflicts')) parts.push(db('sync_conflicts as c').join('field_entries as e', 'e.id', 'c.entry_id').join('initiatives as i', 'i.id', 'e.initiative_id').leftJoin('staff_users as u', 'u.id', 'c.submitted_by')
    .select('c.id', 'i.name as project').select(db.raw("CASE WHEN c.resolved_at IS NULL THEN 'conflict' ELSE 'resolved' END as status")).select('e.entry_type', 'e.occurred_on', 'c.received_at', 'u.display_name as author').select(db.raw("'conflict'::text as kind")));
  const page = crm.pageFrom(query.page), q = require('./validation').text(query.q || '', 'search', 200, false);
  const base = () => db.from(db.unionAll(parts, true).as('work')).modify(builder => {
    if (selected) builder.where('status', selected);
    if (q) builder.whereILike('project', '%' + q.replace(/[\\%_]/g, '\\$&') + '%');
  });
  const [count, items] = await Promise.all([base().count('* as n').first(), base().select('*').orderByRaw("CASE WHEN status IN ('pending','conflict') THEN 0 ELSE 1 END, CASE WHEN status IN ('pending','conflict') THEN received_at END ASC, received_at DESC").orderBy('id').limit(50).offset((page - 1) * 50)]);
  return { title: 'Review', selected, q, page, items, fieldProjects:user.role==='admin'?await db('initiatives').select('id','name','kind','active','is_demo').orderBy('name'):null, total: Number(count.n), hasMore: page * 50 < Number(count.n) };
}
module.exports = { anyPermission, donorPage, teamPage, guidePage, reviewPage };
