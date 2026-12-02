const crypto = require('node:crypto');
const v = require('./validation');
const { audit, hashPassword } = require('./security');
const access=require('./access');
const ROLES = Object.freeze(Object.keys(access.PRESETS));
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
async function transaction(db, operation) {
  try { return await db.transaction(operation); }
  catch (error) {
    // A concurrent operator CLI provision must not leak SQL values (including hashes).
    if (error.code === '23505') throw fail('This account or invitation changed. Refresh or ask an administrator for a new link.');
    throw error;
  }
}
function version(value) {
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw fail('Refresh Manage staff before trying again.');
  return Number(value);
}
function invitationInput(input) {
  const email = v.text(input.email || '', 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Enter a valid email address.');
  return { email, display_name: v.text(input.display_name || '', 'name', 100), role: v.text(input.role,'role',60) };
}
function accessInput(input) {
  if (!['true', 'false'].includes(String(input.active))) throw fail('Choose active or disabled access.');
  return { role: v.text(input.role,'role',60), active: String(input.active) === 'true', version: version(input.version), permission_override: input.permission_mode==='custom'?access.normalize(input.permissions):null };
}
async function lockStaff(tx) {
  // Serialize access changes, invitations and acceptance, including the last-admin check.
  await tx.raw('SELECT pg_advisory_xact_lock(20261201, 2)');
}
async function administrator(tx, actor) {
  await lockStaff(tx);
  const current = await tx('staff_users').where({ id: actor.id, active: true, role: 'admin' }).first();
  if (!current || current.auth_version !== actor.auth_version) throw fail('Your access changed. Sign in again.', 403);
}
async function staffList(db) {
  const [users, invitations] = await Promise.all([
    db('staff_users').select('id', 'display_name', 'email', 'role', 'active', 'version', 'created_at', 'permission_override').select(db.raw('mfa_secret IS NOT NULL AS mfa_ready')).orderBy('display_name').orderBy('id'),
    db('staff_invitations').whereNull('accepted_at').whereNull('revoked_at').select('id', 'display_name', 'email', 'role', 'expires_at', 'version').orderBy('created_at', 'desc'),
  ]);
  return { staff: users, invitations };
}
async function invite(db, actor, input, replaceId = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const row = await transaction(db, async tx => {
    await administrator(tx, actor);
    let values;
    if (replaceId) {
      const old = await tx('staff_invitations').where({ id: v.uuid(replaceId) }).forUpdate().first();
      if (!old || old.accepted_at || old.revoked_at || old.version !== version(input.version)) throw fail('This invitation changed. Refresh Manage staff.', 409);
      values = { email: old.email, display_name: old.display_name, role: old.role };
      await tx('staff_invitations').where({ id: old.id }).update({ revoked_at: tx.fn.now(), revoked_by: actor.id, version: old.version + 1 });
      await audit(tx, actor.id, 'staff.invitation_replaced', 'staff_invitation', old.id);
    } else values = invitationInput(input);
    if(!await tx('staff_roles').where({slug:values.role}).whereNull('deleted_at').first())throw fail('Choose an available role.');
    if (await tx('staff_users').where({ email: values.email }).first()) throw fail('That email already has a staff account. Manage its access below.');
    const previous = await tx('staff_invitations').where({ email: values.email }).whereNull('accepted_at').whereNull('revoked_at').first();
    if (previous) throw fail('An invitation already exists for that email. Replace or revoke its link below.');
    const [created] = await tx('staff_invitations').insert({ ...values, id: crypto.randomUUID(), token_hash: tokenHash(token), created_by: actor.id,
      expires_at: tx.raw("now() + interval '48 hours'") }).returning(['id', 'display_name', 'email', 'role', 'expires_at']);
    await audit(tx, actor.id, 'staff.invited', 'staff_invitation', created.id, { role: values.role });
    return created;
  });
  return { ...row, token };
}
async function revoke(db, actor, id, expected) {
  return transaction(db, async tx => {
    await administrator(tx, actor);
    const row = await tx('staff_invitations').where({ id: v.uuid(id) }).forUpdate().first();
    if (!row || row.accepted_at || row.revoked_at || row.version !== version(expected)) throw fail('This invitation changed. Refresh Manage staff.', 409);
    await tx('staff_invitations').where({ id: row.id }).update({ revoked_at: tx.fn.now(), revoked_by: actor.id, version: row.version + 1 });
    await audit(tx, actor.id, 'staff.invitation_revoked', 'staff_invitation', row.id);
  });
}
async function accessTarget(db, id, input) {
  const values = accessInput(input);
  if(!await db('staff_roles').where({slug:values.role}).whereNull('deleted_at').first())throw fail('Choose an available role.');
  if(values.role==='admin')values.permission_override=null;
  const target = await db('staff_users').where({ id: v.uuid(id) }).select('id', 'display_name', 'email', 'role', 'active', 'version', 'permission_override').first();
  if (!target) throw fail('Staff account not found.', 404);
  if (target.version !== values.version) throw fail('Another administrator changed this account. Refresh Manage staff.', 409);
  return { target, values };
}
async function changeAccess(db, actor, id, input) {
  return transaction(db, async tx => {
    await administrator(tx, actor);
    const { target, values } = await accessTarget(tx, id, input);
    if (target.role === values.role && target.active === values.active && JSON.stringify(target.permission_override)===JSON.stringify(values.permission_override)) return;
    if (target.id === actor.id) throw fail('Ask another administrator to change your own access.');
    if (target.active && target.role === 'admin' && (!values.active || values.role !== 'admin')) {
      const { total } = await tx('staff_users').where({ active: true, role: 'admin' }).count('* as total').first();
      if (Number(total) <= 1) throw fail('Keep at least one active administrator.');
    }
    await tx('staff_users').where({ id: target.id }).update({ role: values.role, active: values.active, permission_override:values.permission_override===null?null:JSON.stringify(values.permission_override), version: target.version + 1, auth_version: tx.raw('auth_version + 1') });
    await audit(tx, actor.id, 'staff.access_changed', 'staff', target.id, { previous_role: target.role, role: values.role, active: values.active });
  });
}
function validToken(token) { return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token); }
const invalidInvitation = () => fail('This invitation is invalid, expired or already used. Ask your administrator for a new link.', 400);
async function lookupInvitation(db, token) {
  if (!validToken(token)) throw invalidInvitation();
  const row = await db('staff_invitations').where({ token_hash: tokenHash(token) }).whereNull('accepted_at').whereNull('revoked_at').where('expires_at', '>', db.fn.now()).first();
  if (!row || !await db('staff_roles').where({slug:row.role}).whereNull('deleted_at').first()) throw invalidInvitation();
  return row;
}
async function accept(db, token, password, confirmation) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 200) throw fail('Choose a password between 12 and 200 characters.');
  if (password !== confirmation) throw fail('The passwords must match.');
  // Reject bad links before expensive hashing, and check again under the lock.
  await lookupInvitation(db, token);
  const encoded = await hashPassword(password);
  return transaction(db, async tx => {
    await lockStaff(tx);
    const invitation = await lookupInvitation(tx, token);
    if (await tx('staff_users').where({ email: invitation.email }).first()) throw invalidInvitation();
    const id = crypto.randomUUID();
    await tx('staff_users').insert({ id, email: invitation.email, display_name: invitation.display_name, role: invitation.role, password_hash: encoded });
    await tx('staff_invitations').where({ id: invitation.id }).update({ accepted_at: tx.fn.now(), accepted_by: id, version: invitation.version + 1 });
    await audit(tx, id, 'staff.invitation_accepted', 'staff_invitation', invitation.id, { staff_id: id });
    return id;
  });
}
module.exports = { ROLES, staffList, invite, revoke, accessTarget, changeAccess, lookupInvitation, accept };
