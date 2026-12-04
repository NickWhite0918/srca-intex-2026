// Permissions are checked on the server and scoped in SQL. Admin is a fixed bypass.
const v = require('./validation');
const CATALOG = Object.freeze({
  'crm.view': 'CRM · view permitted leads',
  'crm.create': 'CRM · create leads',
  'crm.edit': 'CRM · edit permitted leads and notes',
  'crm.contact': 'CRM · contact leads / message drafts / Slack guidance',
  'crm.archive': 'CRM · archive and restore',
  'crm.all': 'CRM · access all leads',
  'crm.assign': 'CRM · assign owners and collaborators',
  'donors.view': 'Donors & partners · view directory and giving history',
  'donations.view': 'Donations · view permitted gifts',
  'field.view': 'Field · view entries',
  'field.submit': 'Field · submit entries',
  'field.all': 'Field · view all entries',
  'field.review': 'Field · approve/reject entries',
  'field.consent': 'Field · withdraw photo consent',
  'field.conflicts': 'Field · view sync conflicts',
  'pitches.view': 'Pitches · view',
  'pitches.edit': 'Pitches · review',
  'content.view': 'Content · view drafts/history',
  'content.edit': 'Content · edit drafts and story consent',
  'content.publish': 'Content · review/publish/unpublish',
  'site.propose': 'Site assistant · propose code changes',
  'site.deploy': 'Site assistant · approve live deployments',
  'roadmap.view': 'Team roadmap · view',
});
const preset = (list) => Object.fromEntries(list.map((key) => [key, true]));
const PRESETS = Object.freeze({
  admin: { name: 'Admin', permissions: {} },
  manager: { name: 'Manager', permissions: preset(Object.keys(CATALOG)) },
  editor: { name: 'Editor (existing)', permissions: preset(Object.keys(CATALOG)) },
  viewer: { name: 'Viewer', permissions: preset(['content.view', 'roadmap.view']) },
  'crm-manager': {
    name: 'CRM manager',
    permissions: preset([
      'crm.view',
      'crm.create',
      'crm.edit',
      'crm.contact',
      'crm.archive',
      'crm.all',
      'crm.assign',
      'donors.view',
      'donations.view',
    ]),
  },
  'relationship-staff': {
    name: 'Relationship staff',
    permissions: preset([
      'crm.view',
      'crm.create',
      'crm.edit',
      'crm.contact',
      'donors.view',
      'donations.view',
    ]),
  },
  'field-worker': { name: 'Field worker', permissions: preset(['field.view', 'field.submit']) },
  'field-reviewer': {
    name: 'Field reviewer',
    permissions: preset(['field.view', 'field.all', 'field.review', 'field.consent', 'field.conflicts']),
  },
  'content-editor': { name: 'Content editor', permissions: preset(['content.view', 'content.edit']) },
});
const fail = (message, status = 403) => Object.assign(new Error(message), { status });
function can(user, key) {
  return Boolean(
    user &&
      (user.role === 'admin' || (user.permissions || PRESETS[user.role]?.permissions || {})[key] === true),
  );
}
function requirePermission(key) {
  return (req, res, next) => {
    if (!req.user)
      return req.path.startsWith('/api/')
        ? res.status(401).json({ error: 'Sign in again. Locally saved entries remain on this device.' })
        : res.redirect('/login');
    if (!can(req.user, key))
      return req.path.startsWith('/api/')
        ? res.status(403).json({ error: 'Your account does not have access to this action.' })
        : res
            .status(403)
            .render('message', {
              title: 'Access restricted',
              message: 'Your account does not have access to this action.',
            });
    next();
  };
}
function normalize(input) {
  const keys = Array.isArray(input) ? input : input ? [input] : [];
  if (keys.some((key) => !Object.hasOwn(CATALOG, key))) throw fail('Choose permissions from the list.', 400);
  const result = preset(keys);
  for (const [key, parent] of Object.entries({
    'crm.create': 'crm.view',
    'crm.edit': 'crm.view',
    'crm.contact': 'crm.view',
    'crm.archive': 'crm.edit',
    'crm.all': 'crm.view',
    'crm.assign': 'crm.all',
    'donors.view': 'crm.view',
    'donations.view': 'crm.view',
    'field.submit': 'field.view',
    'field.all': 'field.view',
    'field.review': 'field.all',
    'field.consent': 'field.all',
    'field.conflicts': 'field.all',
    'pitches.edit': 'pitches.view',
    'content.edit': 'content.view',
    'content.publish': 'content.view',
    'site.propose': 'content.edit',
    'site.deploy': 'content.edit',
  })) {
    if (result[key]) result[parent] = true;
  }
  // Expand dependency chains independently of catalog ordering.
  if (result['site.propose'] || result['site.deploy']) result['content.view'] = true;
  if (result['crm.assign']) result['crm.view'] = true;
  if (result['crm.archive']) result['crm.view'] = true;
  if (result['field.all']) result['field.view'] = true;
  return result;
}
async function load(db, user) {
  if (!user) return null;
  const row = await db('staff_roles').where({ slug: user.role }).whereNull('deleted_at').first();
  if (!row) throw fail('Your role is unavailable. Ask an administrator.', 403);
  return {
    ...user,
    permissions: user.role === 'admin' ? {} : user.permission_override || row.permissions,
    role_name: row.name,
  };
}
async function current(tx, actor) {
  // Same lock as staff/role changes, preventing access changes racing an authorized write.
  await tx.raw('SELECT pg_advisory_xact_lock(20261201, 2)');
  const row = await tx('staff_users').where({ id: actor.id, active: true }).first();
  if (!row || row.auth_version !== (actor.auth_version || 1))
    throw fail('Your access changed. Sign in again.');
  return load(tx, row);
}
function scopeContacts(query, db, user, alias = 'c', write = false) {
  if (!can(user, 'crm.view')) return query.whereRaw('false');
  if (can(user, 'crm.all')) return query;
  return query.where(function () {
    this.where(`${alias}.owner_id`, user.id).orWhereExists(
      db('contact_access as ca')
        .select(db.raw('1'))
        .whereRaw('ca.contact_id = ??.id', [alias])
        .where('ca.staff_id', user.id)
        .modify((q) => {
          if (write) q.where('ca.access', 'edit');
        }),
    );
  });
}
async function contactAccess(db, user, id, write = false, permission = write ? 'crm.edit' : 'crm.view') {
  if (!can(user, permission)) throw fail('Your role does not allow this action.');
  const row = await scopeContacts(db('contacts as c').where('c.id', v.uuid(id)), db, user, 'c', write).first(
    'c.*',
  );
  if (!row) throw fail('Contact not found or not shared with you.', 404);
  return row;
}
async function editable(db, user, id, permission = 'crm.edit') {
  try {
    await contactAccess(db, user, id, true, permission);
    return true;
  } catch (e) {
    if ([403, 404].includes(e.status)) return false;
    throw e;
  }
}
function scopeEntries(query, user, alias = 'e') {
  if (!can(user, 'field.view')) return query.whereRaw('false');
  return can(user, 'field.all') ? query : query.where(`${alias}.recorded_by`, user.id);
}
module.exports = {
  CATALOG,
  PRESETS,
  can,
  canSeeGiving: user => can(user, 'donors.view') || can(user, 'donations.view'),
  requirePermission,
  normalize,
  load,
  current,
  scopeContacts,
  contactAccess,
  editable,
  scopeEntries,
  fail,
};
