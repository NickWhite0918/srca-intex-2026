const crypto = require('node:crypto');
const v = require('./validation');
const { audit, hashPassword, decrypt, totp } = require('./security');
const access = require('./access');
const ROLES = Object.freeze(Object.keys(access.PRESETS));
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const tokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
async function transaction(db, operation) {
  try {
    return await db.transaction(operation);
  } catch (error) {
    // A concurrent operator CLI provision must not leak SQL values (including hashes).
    if (error.code === '23505')
      throw fail('This account or invitation changed. Refresh or ask an administrator for a new link.');
    throw error;
  }
}
function version(value) {
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value)))
    throw fail('Refresh Manage staff before trying again.');
  return Number(value);
}
function invitationInput(input) {
  const email = v.text(input.email || '', 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Enter a valid email address.');
  return {
    email,
    display_name: v.text(input.display_name || '', 'name', 100),
    role: v.text(input.role, 'role', 60),
  };
}
function accessInput(input) {
  if (!['true', 'false'].includes(String(input.active))) throw fail('Choose active or disabled access.');
  return {
    role: v.text(input.role, 'role', 60),
    active: String(input.active) === 'true',
    version: version(input.version),
    permission_override: input.permission_mode === 'custom' ? access.normalize(input.permissions) : null,
  };
}
async function lockStaff(tx) {
  // Serialize access changes, invitations and acceptance, including the last-admin check.
  await tx.raw('SELECT pg_advisory_xact_lock(20261201, 2)');
}
async function administrator(tx, actor) {
  await lockStaff(tx);
  const current = await tx('staff_users').where({ id: actor.id, active: true, role: 'admin' }).first();
  if (!current || current.auth_version !== actor.auth_version)
    throw fail('Your access changed. Sign in again.', 403);
}
async function staffList(db) {
  const [users, invitations] = await Promise.all([
    db('staff_users').whereNull('purged_at')
      .select(
        'id',
        'display_name',
        'email',
        'role',
        'active',
        'version',
        'created_at',
        'permission_override',
        'deleted_at',
        'login_name',
        'test_login_until',
      )
      .select(db.raw('mfa_secret IS NOT NULL AS mfa_ready'))
      .orderBy('display_name')
      .orderBy('id'),
    db('staff_invitations')
      .whereNull('accepted_at')
      .whereNull('revoked_at')
      .select('id', 'display_name', 'email', 'role', 'expires_at', 'version')
      .orderBy('created_at', 'desc'),
  ]);
  return {
    staff: users.filter((user) => !user.deleted_at),
    deletedAccounts: users.filter((user) => user.deleted_at),
    invitations,
  };
}
async function invite(db, actor, input, replaceId = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const row = await transaction(db, async (tx) => {
    await administrator(tx, actor);
    let values;
    if (replaceId) {
      const old = await tx('staff_invitations')
        .where({ id: v.uuid(replaceId) })
        .forUpdate()
        .first();
      if (!old || old.accepted_at || old.revoked_at || old.version !== version(input.version))
        throw fail('This invitation changed. Refresh Manage staff.', 409);
      values = { email: old.email, display_name: old.display_name, role: old.role };
      await tx('staff_invitations')
        .where({ id: old.id })
        .update({ revoked_at: tx.fn.now(), revoked_by: actor.id, version: old.version + 1 });
      await audit(tx, actor.id, 'staff.invitation_replaced', 'staff_invitation', old.id);
    } else values = invitationInput(input);
    if (!(await tx('staff_roles').where({ slug: values.role }).whereNull('deleted_at').first()))
      throw fail('Choose an available role.');
    if (await tx('staff_users').where({ email: values.email }).first())
      throw fail('That email already has a staff account. Manage its access below.');
    const previous = await tx('staff_invitations')
      .where({ email: values.email })
      .whereNull('accepted_at')
      .whereNull('revoked_at')
      .first();
    if (previous)
      throw fail('An invitation already exists for that email. Replace or revoke its link below.');
    const [created] = await tx('staff_invitations')
      .insert({
        ...values,
        id: crypto.randomUUID(),
        token_hash: tokenHash(token),
        created_by: actor.id,
        expires_at: tx.raw("now() + interval '48 hours'"),
      })
      .returning(['id', 'display_name', 'email', 'role', 'expires_at']);
    await audit(tx, actor.id, 'staff.invited', 'staff_invitation', created.id, { role: values.role });
    return created;
  });
  return { ...row, token };
}
async function revoke(db, actor, id, expected) {
  return transaction(db, async (tx) => {
    await administrator(tx, actor);
    const row = await tx('staff_invitations')
      .where({ id: v.uuid(id) })
      .forUpdate()
      .first();
    if (!row || row.accepted_at || row.revoked_at || row.version !== version(expected))
      throw fail('This invitation changed. Refresh Manage staff.', 409);
    await tx('staff_invitations')
      .where({ id: row.id })
      .update({ revoked_at: tx.fn.now(), revoked_by: actor.id, version: row.version + 1 });
    await audit(tx, actor.id, 'staff.invitation_revoked', 'staff_invitation', row.id);
  });
}
async function accessTarget(db, id, input) {
  const values = accessInput(input);
  if (!(await db('staff_roles').where({ slug: values.role }).whereNull('deleted_at').first()))
    throw fail('Choose an available role.');
  if (values.role === 'admin') values.permission_override = null;
  const target = await db('staff_users')
    .where({ id: v.uuid(id) })
    .whereNull('deleted_at')
    .select('id', 'display_name', 'email', 'role', 'active', 'version', 'permission_override')
    .first();
  if (!target) throw fail('Staff account not found.', 404);
  if (target.version !== values.version)
    throw fail('Another administrator changed this account. Refresh Manage staff.', 409);
  return { target, values };
}
async function deletionTarget(db, actor, id) {
  const target = await db('staff_users')
    .where({ id: v.uuid(id) })
    .whereNull('purged_at')
    .select('id', 'display_name', 'email', 'version', 'deleted_at', 'active', 'role', 'login_name')
    .first();
  if (!target) throw fail('Staff account not found.', 404);
  if (target.id === actor.id) throw fail('Ask another administrator to manage your account.');
  return target;
}
async function changeDeletion(db, actor, id, input, deleting, emergency = null) {
  if (input.confirm !== 'yes') throw fail('Review and confirm the account change first.');
  return transaction(db, async (tx) => {
    // The acting admin must still have access under the same lock as other staff changes.
    await administrator(tx, actor);
    const target = await deletionTarget(tx, actor, id);
    if (target.version !== version(input.version) || Boolean(target.deleted_at) === deleting) {
      throw fail('Another administrator changed this account. Refresh Team before trying again.', 409);
    }
    if (deleting && target.active && target.role === 'admin' && !target.login_name) {
      const { total } = await tx('staff_users').where({ active: true, role: 'admin' }).whereNull('login_name').count('* as total').first();
      if (Number(total) <= 1) throw fail('Keep at least one permanent administrator. The shared test login does not count.');
    }
    if (deleting) await emergency?.revoke(target.id);
    await tx('staff_users')
      .where({ id: target.id })
      .update({
        deleted_at: deleting ? tx.fn.now() : null,
        active: false,
        version: target.version + 1,
        auth_version: tx.raw('auth_version + 1'),
      });
    if (deleting) {
      await tx('staff_password_resets')
        .where({ staff_id: target.id })
        .whereNull('used_at')
        .whereNull('revoked_at')
        .update({ revoked_at: tx.fn.now(), revoked_by: actor.id });
    }
    await audit(
      tx,
      actor.id,
      deleting ? 'staff.account_deleted' : 'staff.account_restored',
      'staff',
      target.id,
    );
  });
}
async function purgeAccount(db, actor, id, input, emergency = null) {
  return transaction(db,async tx=>{
    await administrator(tx,actor);
    const target=await deletionTarget(tx,actor,id);
    if(!target.deleted_at)throw fail('Archive this account before permanently removing it.',409);
    if(target.version!==version(input.version))throw fail('This account changed. Refresh Team.',409);
    if(input.confirm_email!==target.email)throw fail('Type the exact staff email to confirm permanent removal.');
    await emergency?.purge(target.id);
    await tx('field_devices').where({staff_id:target.id}).delete();
    await tx('staff_password_resets').where({staff_id:target.id}).delete();
    await tx('contact_access').where({staff_id:target.id}).delete();
    await tx('site_change_jobs').where({user_id:target.id}).delete();
    await tx('contacts').where({owner_id:target.id}).update({owner_id:null,version:tx.raw('version+1'),updated_at:tx.fn.now()});
    await tx('staff_users').where({id:target.id}).update({
      email:'removed-'+target.id+'@removed.invalid',display_name:'Former staff member',
      password_hash:'!permanently-removed',mfa_secret:null,mfa_last_counter:null,permission_override:null,
      active:false,purged_at:tx.fn.now(),version:target.version+1,auth_version:tx.raw('auth_version+1'),
      failed_attempts:0,locked_until:null,recovery_failed_attempts:0,recovery_locked_until:null
    });
    // A minimal inert attribution row keeps historic field/consent/audit foreign keys intact.
    await audit(tx,actor.id,'staff.account_permanently_removed','staff',target.id);
  });
}
async function changeAccess(db, actor, id, input, emergency = null) {
  return transaction(db, async (tx) => {
    await administrator(tx, actor);
    const { target, values } = await accessTarget(tx, id, input);
    if (
      target.role === values.role &&
      target.active === values.active &&
      JSON.stringify(target.permission_override) === JSON.stringify(values.permission_override)
    )
      return;
    if (target.id === actor.id) throw fail('Ask another administrator to change your own access.');
    if (target.active && target.role === 'admin' && !target.login_name && (!values.active || values.role !== 'admin')) {
      const { total } = await tx('staff_users')
        .where({ active: true, role: 'admin' })
        .whereNull('login_name')
        .count('* as total')
        .first();
      if (Number(total) <= 1) throw fail('Keep at least one active administrator.');
    }
    await emergency?.revoke(target.id);
    await tx('staff_users')
      .where({ id: target.id })
      .update({
        role: values.role,
        active: values.active,
        permission_override:
          values.permission_override === null ? null : JSON.stringify(values.permission_override),
        version: target.version + 1,
        auth_version: tx.raw('auth_version + 1'),
      });
    await audit(tx, actor.id, 'staff.access_changed', 'staff', target.id, {
      previous_role: target.role,
      role: values.role,
      active: values.active,
    });
  });
}
function validToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}
const invalidInvitation = () =>
  fail('This invitation is invalid, expired or already used. Ask your administrator for a new link.', 400);
async function lookupInvitation(db, token) {
  if (!validToken(token)) throw invalidInvitation();
  const row = await db('staff_invitations')
    .where({ token_hash: tokenHash(token) })
    .whereNull('accepted_at')
    .whereNull('revoked_at')
    .where('expires_at', '>', db.fn.now())
    .first();
  if (!row || !(await db('staff_roles').where({ slug: row.role }).whereNull('deleted_at').first()))
    throw invalidInvitation();
  return row;
}
async function accept(db, token, password, confirmation) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 200)
    throw fail('Choose a password between 12 and 200 characters.');
  if (password !== confirmation) throw fail('The passwords must match.');
  // Reject bad links before expensive hashing, and check again under the lock.
  await lookupInvitation(db, token);
  const encoded = await hashPassword(password);
  return transaction(db, async (tx) => {
    await lockStaff(tx);
    const invitation = await lookupInvitation(tx, token);
    if (await tx('staff_users').where({ email: invitation.email }).first()) throw invalidInvitation();
    const id = crypto.randomUUID();
    await tx('staff_users').insert({
      id,
      email: invitation.email,
      display_name: invitation.display_name,
      role: invitation.role,
      password_hash: encoded,
    });
    await tx('staff_invitations')
      .where({ id: invitation.id })
      .update({ accepted_at: tx.fn.now(), accepted_by: id, version: invitation.version + 1 });
    await audit(tx, id, 'staff.invitation_accepted', 'staff_invitation', invitation.id, { staff_id: id });
    return id;
  });
}
// ---- Password resets: an admin creates a private one-time link (24 hours) and sends it to the person.
// Completing it sets a new password, signs the account out everywhere (auth_version), clears any lockout and,
// if requested, clears the authenticator so the person enrolls a new one at their next sign-in.
const invalidReset = () =>
  fail(
    'This password reset link is invalid, expired or already used. Ask an administrator for a new link.',
    400,
  );
function checkPasswordChoice(password, confirmation) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 200)
    throw fail('Choose a password between 12 and 200 characters.');
  if (password !== confirmation) throw fail('The passwords must match.');
}
async function createReset(db, actor, id, input = {}, emergency = null) {
  const resetMfa = input.reset_mfa === 'yes';
  const token = crypto.randomBytes(32).toString('base64url');
  const row = await transaction(db, async (tx) => {
    await administrator(tx, actor);
    const target = await tx('staff_users')
      .where({ id: v.uuid(id) })
      .forUpdate()
      .first();
    if (!target) throw fail('Staff account not found.', 404);
    if (target.id === actor.id) throw fail('Ask another administrator to reset your own password.');
    if (!target.active) throw fail('Restore this account’s access before resetting its password.');
    if (resetMfa) await emergency?.revoke(target.id);
    // Only the newest link works: creating one revokes any earlier unused link for this person.
    await tx('staff_password_resets')
      .where({ staff_id: target.id })
      .whereNull('used_at')
      .whereNull('revoked_at')
      .update({ revoked_at: tx.fn.now(), revoked_by: actor.id });
    const [created] = await tx('staff_password_resets')
      .insert({
        id: crypto.randomUUID(),
        staff_id: target.id,
        token_hash: tokenHash(token),
        reset_mfa: resetMfa,
        created_by: actor.id,
        expires_at: tx.raw("now() + interval '24 hours'"),
      })
      .returning(['id', 'expires_at', 'reset_mfa']);
    await audit(tx, actor.id, 'staff.password_reset_created', 'staff', target.id, { reset_mfa: resetMfa });
    return { ...created, display_name: target.display_name, email: target.email };
  });
  return { ...row, token };
}
async function lookupReset(db, token) {
  if (!validToken(token)) throw invalidReset();
  const row = await db('staff_password_resets as r')
    .join('staff_users as u', 'u.id', 'r.staff_id')
    .where({ 'r.token_hash': tokenHash(token), 'u.active': true })
    .whereNull('r.used_at')
    .whereNull('r.revoked_at')
    .where('r.expires_at', '>', db.fn.now())
    .select('r.id', 'r.staff_id', 'r.reset_mfa', 'r.expires_at', 'u.display_name', 'u.email')
    .first();
  if (!row) throw invalidReset();
  return row;
}
async function completeReset(db, token, password, confirmation) {
  checkPasswordChoice(password, confirmation);
  // Reject bad links before expensive hashing, and check again under the lock.
  await lookupReset(db, token);
  const encoded = await hashPassword(password);
  return transaction(db, async (tx) => {
    await lockStaff(tx);
    const reset = await lookupReset(tx, token);
    const user = await tx('staff_users').where({ id: reset.staff_id }).forUpdate().first();
    const changes = {
      password_hash: encoded,
      auth_version: user.auth_version + 1,
      version: user.version + 1,
      failed_attempts: 0,
      locked_until: null,
    };
    if (reset.reset_mfa) Object.assign(changes, { mfa_secret: null, mfa_last_counter: null });
    await tx('staff_users').where({ id: user.id }).update(changes);
    await tx('staff_password_resets').where({ id: reset.id }).update({ used_at: tx.fn.now() });
    await audit(tx, user.id, 'staff.password_reset_completed', 'staff', user.id, {
      reset_mfa: reset.reset_mfa,
    });
    return { id: user.id, authVersion: user.auth_version + 1 };
  });
}
// ---- Self-service reset ("Forgot your password?" on the sign-in page). The person proves who they are with their
// email and a fresh code from the authenticator they already enrolled, then chooses a new password. A wrong email,
// an unenrolled account and a wrong code all get the same answer. Codes can't be reused (mfa_last_counter), and
// failures count toward the same 15-minute lock as password sign-in. Someone who lost their authenticator still
// needs an admin's reset link (createReset with reset_mfa).
const selfResetFailed = () =>
  fail(
    'That email and authenticator code don’t match an account we can reset. Use a fresh code from the SRCA authenticator entry. After repeated failed recovery attempts, wait 15 minutes. Lost your authenticator? Ask an SRCA administrator for a reset link.',
    400,
  );
async function verifySelfReset(db, encryptionKey, input = {}) {
  const email = String(input.email || '')
    .trim()
    .toLowerCase()
    .slice(0, 254);
  const code = String(input.code || '').replace(/\s+/g, '');
  if (!email || !/^\d{6}$/.test(code)) throw selfResetFailed();
  const result = await db.transaction(async (tx) => {
    const user = await tx('staff_users').where({ email, active: true }).forUpdate().first();
    // A fresh enrolled MFA code can recover a password-locked account. This endpoint has its own rate limit;
    // password guesses must not lock the legitimate owner out of recovery as well.
    if (!user || !user.mfa_secret) return null;
    if (user.recovery_locked_until && new Date(user.recovery_locked_until) > new Date()) return null;
    const delta = totp(user.email, decrypt(user.mfa_secret, encryptionKey)).validate({
      token: code,
      window: 1,
    });
    const counter = Math.floor(Date.now() / 30000) + (delta || 0);
    if (delta === null || (user.mfa_last_counter !== null && counter <= Number(user.mfa_last_counter))) {
      await tx('staff_users')
        .where({ id: user.id })
        .update({
          recovery_failed_attempts: tx.raw(
            'CASE WHEN recovery_locked_until IS NOT NULL THEN 1 ELSE recovery_failed_attempts + 1 END',
          ),
          recovery_locked_until: tx.raw(
            "CASE WHEN recovery_locked_until IS NULL AND recovery_failed_attempts >= 9 THEN now() + interval '15 minutes' ELSE NULL END",
          ),
        });
      return null;
    }
    await tx('staff_users')
      .where({ id: user.id })
      .update({ mfa_last_counter: counter, recovery_failed_attempts: 0, recovery_locked_until: null });
    await audit(tx, user.id, 'staff.password_reset_verified', 'staff', user.id);
    return { id: user.id, authVersion: user.auth_version, name: user.display_name };
  });
  if (!result) throw selfResetFailed();
  return result;
}
async function completeSelfReset(db, verified, password, confirmation) {
  checkPasswordChoice(password, confirmation);
  const encoded = await hashPassword(password);
  return transaction(db, async (tx) => {
    await lockStaff(tx);
    const user = await tx('staff_users').where({ id: verified.id, active: true }).forUpdate().first();
    if (!user || user.auth_version !== verified.authVersion)
      throw fail(
        'This reset expired because the account changed. Start again from “Forgot your password?”.',
        400,
      );
    await tx('staff_users')
      .where({ id: user.id })
      .update({
        password_hash: encoded,
        auth_version: user.auth_version + 1,
        version: user.version + 1,
        failed_attempts: 0,
        locked_until: null,
      });
    await audit(tx, user.id, 'staff.password_reset_self', 'staff', user.id);
    return { id: user.id, authVersion: user.auth_version + 1 };
  });
}
module.exports = {
  ROLES,
  staffList,
  invite,
  revoke,
  accessTarget,
  changeAccess,
  deletionTarget,
  changeDeletion,
  purgeAccount,
  lookupInvitation,
  accept,
  createReset,
  lookupReset,
  completeReset,
  verifySelfReset,
  completeSelfReset,
};
