const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const { checkPassword, decrypt, totp, audit } = require('./security');
const problem = message => Object.assign(new Error(message), { status: 503 });
function createEmergencyRecovery(config, client = new LambdaClient({ region: config.awsRegion, maxAttempts: 1 })) {
  if (!config.emergencyRecoveryFunction) return null;
  const url = /^https:\/\/[a-z0-9]+\.lambda-url\.us-east-2\.on\.aws\/$/.test(config.emergencyRecoveryUrl || '') ? config.emergencyRecoveryUrl : null;
  async function invoke(payload) {
    try {
      const result = await client.send(new InvokeCommand({ FunctionName: config.emergencyRecoveryFunction, Payload: Buffer.from(JSON.stringify(payload)) }), { abortSignal: AbortSignal.timeout(20000) });
      const response = !result.FunctionError && JSON.parse(Buffer.from(result.Payload).toString());
      if (!response?.ok) throw Object.assign(Error(response?.message || 'The recovery service could not confirm this request.'), { status: response?.status || 503, emergencyResponse: true });
      return response;
    } catch (error) {
      if (error.emergencyResponse && payload.action.startsWith('website-')) throw Object.assign(error, { recoveryError: true });
      throw problem(payload.action.startsWith('website-') ? 'The recovery request could not be confirmed. Check recovery progress before retrying; a requested restore may already be running.' : 'Emergency access could not be synchronized. The website access change was stopped. Retry or ask the AWS owner to check the independent recovery service.');
    }
  }
  return { url, revoke: staffId => invoke({ action: 'revoke', staffId }), purge: staffId => invoke({ action: 'purge', staffId }), enroll: user => invoke({ action: 'enroll', staffId: user.id, email: user.email, authVersion: user.auth_version }),
    recoveryStatus: staffId => invoke({ action: 'website-status', staffId }),
    startRecovery: (staffId, selection) => invoke({ action: 'website-start', staffId, ...selection }) };
}
async function enrollAdministrator(db, actor, input, encryptionKey, emergency) {
  if (!emergency?.url) throw problem('Independent emergency sign-in has not been connected yet.');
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
