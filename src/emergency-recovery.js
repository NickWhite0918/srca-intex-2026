const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const { checkPassword, decrypt, totp, audit } = require('./security');
const problem = message => Object.assign(new Error(message), { status: 503 });
function createEmergencyRecovery(config, client = new LambdaClient({ region: config.awsRegion, maxAttempts: 1 })) {
  if (!config.emergencyRecoveryFunction || !/^https:\/\/[a-z0-9]+\.lambda-url\.us-east-2\.on\.aws\/$/.test(config.emergencyRecoveryUrl || '')) return null;
  async function invoke(payload) {
    try {
      const result = await client.send(new InvokeCommand({ FunctionName: config.emergencyRecoveryFunction, Payload: Buffer.from(JSON.stringify(payload)) }), { abortSignal: AbortSignal.timeout(20000) });
      const response = !result.FunctionError && JSON.parse(Buffer.from(result.Payload).toString());
      if (!response?.ok) throw Error('Emergency access not synchronized');
      return response;
    } catch { throw problem('Emergency access could not be synchronized. The website access change was stopped. Retry or ask the AWS owner to check the independent recovery service.'); }
  }
  return { url: config.emergencyRecoveryUrl, revoke: staffId => invoke({ action: 'revoke', staffId }), purge: staffId => invoke({ action: 'purge', staffId }), enroll: user => invoke({ action: 'enroll', staffId: user.id, email: user.email, authVersion: user.auth_version }) };
}
async function enrollAdministrator(db, actor, input, encryptionKey, emergency) {
  if (!emergency) throw problem('Independent emergency sign-in has not been connected yet.');
  const result = await db.transaction(async tx => {
    await tx.raw('SELECT pg_advisory_xact_lock(20261201, 2)');
    const user = await tx('staff_users').where({ id: actor.id, role: 'admin', active: true }).whereNull('deleted_at').forUpdate().first();
    const denied = () => Object.assign(new Error('Verify your current website password and a fresh website authenticator code.'), { status: 400 });
    if (!user || user.auth_version !== actor.auth_version || !user.mfa_secret || typeof input.password !== 'string' || input.password.length > 200 || !/^\d{6}$/.test(input.code || '')) throw denied();
    const delta = totp(user.email, decrypt(user.mfa_secret, encryptionKey)).validate({ token: input.code, window: 1 });
    const counter = Math.floor(Date.now() / 30000) + (delta || 0);
    if (delta === null || (user.mfa_last_counter !== null && counter <= Number(user.mfa_last_counter)) || !(await checkPassword(input.password, user.password_hash))) throw denied();
    const enrolled = await emergency.enroll(user);
    await tx('staff_users').where({ id: user.id }).update({ mfa_last_counter: counter });
    await audit(tx, user.id, 'database_recovery.emergency_enrollment', 'staff', user.id);
    return enrolled;
  });
  return { url: emergency.url, enrolled: result.enrolled, setupUrl: result.token ? emergency.url + '#' + result.token : null };
}
module.exports = { createEmergencyRecovery, enrollAdministrator };
