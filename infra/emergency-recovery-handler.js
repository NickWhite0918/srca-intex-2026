'use strict';
// Independent of Beanstalk and PostgreSQL. No request bodies, identity tokens or secrets are logged.
const crypto = require('node:crypto');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });
function createHandler({ cognito, store, invoke, configuration, github, env, page, now = () => Date.now() }) {
  const seconds = () => Math.floor(now() / 1000);
  async function directory(id) { return await store.get('ADMIN#' + id); }
  async function rate(ip) {
    const n = await store.increment('RATE#' + hash(ip || 'unknown') + '#' + Math.floor(seconds() / 300), seconds() + 600);
    if (n > 40) throw fail(429, 'Too many attempts. Wait five minutes.');
  }
  async function authenticated(event) {
    const authorization = event.headers?.authorization || '';
    if (!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(authorization)) throw fail(401, 'Sign in with your emergency account and MFA.');
    const token = authorization.slice(7);
    let claims;
    try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()); } catch { throw fail(401, 'Sign in again.'); }
    if (claims.iss !== `https://cognito-idp.${env.region}.amazonaws.com/${env.pool}` || claims.client_id !== env.client ||
        claims.token_use !== 'access' || !Number.isInteger(claims.auth_time) || seconds() - claims.auth_time > 600 || claims.auth_time > seconds() + 30) {
      throw fail(401, 'Sign in again with MFA. Emergency sessions last ten minutes.');
    }
    // GetUser validates signature/expiry and revocation with Cognito, rather than trusting decoded claims.
    const user = await cognito('GetUser', { AccessToken: token });
    const entry = uuid.test(user.Username) && await directory(user.Username);
    if (!entry?.active || entry.sub !== claims.sub || !user.UserMFASettingList?.includes('SOFTWARE_TOKEN_MFA')) {
      throw fail(403, 'Emergency access is not active for this administrator.');
    }
    const current = await cognito('AdminGetUser', { UserPoolId: env.pool, Username: user.Username });
    if (!current.Enabled || !current.UserMFASettingList?.includes('SOFTWARE_TOKEN_MFA') ||
        current.UserAttributes?.find(a => a.Name === 'sub')?.Value !== entry.sub) throw fail(403, 'Emergency access was revoked.');
    return { id: user.Username, sub: entry.sub };
  }
  async function internal(event) {
    if (!uuid.test(event.staffId || '')) throw fail(400, 'Invalid administrator identity.');
    // IAM InvokeFunction only: HTTP/Function URL events always use the authenticated HTTP path.
    // The website has already checked the current Admin role and CSRF token.
    if (event.action === 'website-status') return { ok: true, progress: await progress() };
    if (event.action === 'website-start') return coordinatedStart(event);
    const key = 'ADMIN#' + event.staffId;
    if (['revoke','purge'].includes(event.action)) {
      const entry = await directory(event.staffId);
      if (!entry) {
        if(event.action==='purge'){try{await cognito('AdminDeleteUser',{UserPoolId:env.pool,Username:event.staffId});}catch(error){if(error.name!=='UserNotFoundException')throw error;}}
        return {ok:true};
      }
      // Deny first. If Cognito is unavailable, the directory still blocks existing tokens.
      await store.put(key, { ...entry, active: false, epoch: crypto.randomUUID() });
      try {
        await cognito('AdminDisableUser', { UserPoolId: env.pool, Username: event.staffId });
        await cognito('AdminUserGlobalSignOut', { UserPoolId: env.pool, Username: event.staffId });
      } catch(error){if(error.name!=='UserNotFoundException')throw error;}
      if(event.action==='purge'){
        try{await cognito('AdminDeleteUser',{UserPoolId:env.pool,Username:event.staffId});}catch(error){if(error.name!=='UserNotFoundException')throw error;}
        await store.remove(key);
      }
      return { ok: true };
    }
    if (event.action !== 'enroll' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(event.email || '') || !Number.isInteger(event.authVersion)) {
      throw fail(400, 'Invalid enrollment.');
    }
    let user;
    try { user = await cognito('AdminGetUser', { UserPoolId: env.pool, Username: event.staffId }); }
    catch (error) { if (error.name !== 'UserNotFoundException') throw error; }
    if (!user) {
      const result = await cognito('AdminCreateUser', { UserPoolId: env.pool, Username: event.staffId, MessageAction: 'SUPPRESS',
        UserAttributes: [{ Name: 'email', Value: event.email }, { Name: 'email_verified', Value: 'true' }] });
      user = { ...result.User, UserAttributes: result.User.Attributes };
    }
    const sub = user.UserAttributes.find(a => a.Name === 'sub')?.Value;
    if (!sub) throw fail(503, 'Emergency enrollment is unavailable.');
    const old = await directory(event.staffId);
    // Re-enrollment never grants access from an old enrollment token or existing access token.
    if (old?.active && old.authVersion === event.authVersion && user.UserMFASettingList?.includes('SOFTWARE_TOKEN_MFA')) return { ok: true, enrolled: true };
    await cognito('AdminEnableUser', { UserPoolId: env.pool, Username: event.staffId });
    const token = crypto.randomBytes(32).toString('base64url');
    const epoch = crypto.randomUUID();
    await store.put(key, { sub, active: false, authVersion: event.authVersion, epoch });
    await store.put('ENROLL#' + hash(token), { staffId: event.staffId, sub, epoch, expires: seconds() + 900 });
    return { ok: true, token };
  }
  async function snapshotState() {
    const config = await configuration();
    if (!/^srca-[a-z0-9-]+\.[a-z0-9-]+\.us-east-2\.rds\.amazonaws\.com$/.test(config.DB_HOST || '')) throw fail(503, 'The active database cannot be verified.');
    if (env.rehearsal && !/^srca-rehearsal-(?:source|live-[a-f0-9]{24})\./.test(config.DB_HOST)) throw fail(503, 'A rehearsal cannot use the production database.');
    const state = await invoke({ action: 'status', host: config.DB_HOST });
    if (!state.ok) throw fail(503, 'Recovery points are temporarily unavailable.');
    return { config, state };
  }
  async function progress() {
    const lock = await store.get('RECOVERY#ACTIVE') || await store.get('RECOVERY#LAST');
    if (!lock) return null;
    const result = await github('GET', '/actions/workflows/database-recovery.yml/runs?event=workflow_dispatch&branch=main&per_page=30');
    const run = result.workflow_runs.find(item => item.display_title === 'Recover database ' + lock.request);
    if (!run) return { request: lock.request, status: 'Dispatch pending or uncertain; do not start another restore.', conclusion: null };
    if (run.status === 'completed' && run.conclusion === 'success') {
      await store.put('RECOVERY#LAST', lock);
      if ((await store.get('RECOVERY#ACTIVE'))?.request === lock.request) {
        try { await store.remove('RECOVERY#ACTIVE', { request: lock.request }); }
        catch (error) { if (error.name !== 'ConditionalCheckFailedException' && error.status !== 409) throw error; }
      }
    }
    return { request: lock.request, status: run.status, conclusion: run.conclusion, url: run.html_url };
  }
  async function coordinatedStart(selected) {
    if (!uuid.test(selected.request || '') || !['snapshot', 'time'].includes(selected.mode)) throw fail(400, 'Invalid recovery request.');
    const { config, state } = await snapshotState();
    const point = selected.mode === 'snapshot'
      ? state.snapshots.find(s => s.id === selected.point && s.ready && s.createdAt === selected.time)
      : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(selected.point || '') && selected.time === selected.point && state.latest && selected.time <= state.latest;
    if (!env.enabled || config.DATABASE_RECOVERY_LIVE_ENABLED !== 'true' || selected.host !== config.DB_HOST || !point) throw fail(409, 'Recovery configuration changed or live recovery is disabled. Review again.');
    try { await store.put('RECOVERY#ACTIVE', { request: selected.request, started: seconds() }, true); }
    catch (error) { if (error.name === 'ConditionalCheckFailedException' || error.status === 409) throw fail(409, 'A recovery is active or needs operator review. Check progress before retrying.'); throw error; }
    // Persist before dispatch. A timeout never clears the lock or starts another restore automatically.
    await github('POST', '/actions/workflows/database-recovery.yml/dispatches', { ref: 'main', inputs: { request_id: selected.request, mode: selected.mode, point: selected.point, recovery_time: selected.time, source_host: selected.host, rehearsal: String(Boolean(env.rehearsal)), rehearsal_fault: env.rehearsal && env.lostReopen ? 'lost-reopen' : 'none' } });
    return { ok: true, request: selected.request };
  }
  async function http(event) {
    const method = event.requestContext.http.method, route = event.rawPath;
    if (method === 'GET' && route === '/') return { html: page };
    if (method !== 'POST' || !(event.headers['content-type'] || '').startsWith('application/json')) throw fail(405, 'Use the recovery page.');
    // No cookies/CORS: a foreign page cannot submit credentials or bearer-authenticated commands.
    const origin = event.headers.origin;
    if (origin !== 'https://' + event.requestContext.domainName) throw fail(403, 'Open the recovery page directly.');
    if ((event.body || '').length > 16000 || event.isBase64Encoded) throw fail(400, 'Invalid request.');
    let body; try { body = JSON.parse(event.body || '{}'); } catch { throw fail(400, 'Invalid request.'); }
    if (route.startsWith('/auth/')) {
      await rate(event.requestContext.http.sourceIp);
      if (route === '/auth/enroll') {
        if (!/^[A-Za-z0-9_-]{43}$/.test(body.token || '') || typeof body.password !== 'string' || body.password.length < 14 || body.password.length > 128) throw fail(400, 'Use your private enrollment link and a password of 14–128 characters.');
        const key = 'ENROLL#' + hash(body.token), link = await store.get(key);
        const entry = link && await directory(link.staffId);
        if (!link || link.expires < seconds() || !entry || entry.epoch !== link.epoch) throw fail(400, 'Enrollment link expired. Create a new one from the website.');
        await store.remove(key, { epoch: link.epoch });
        await cognito('AdminSetUserPassword', { UserPoolId: env.pool, Username: link.staffId, Password: body.password, Permanent: true });
        await store.put('ADMIN#' + link.staffId, { ...entry, active: true }, { epoch: link.epoch });
        return { ok: true };
      }
      if (route === '/auth/sign-in') {
        if (typeof body.email !== 'string' || body.email.length > 254 || typeof body.password !== 'string' || body.password.length > 128) throw fail(400, 'Check your emergency account details.');
        const result = await cognito('InitiateAuth', { ClientId: env.client, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: body.email, PASSWORD: body.password } });
        if (!['MFA_SETUP', 'SOFTWARE_TOKEN_MFA'].includes(result.ChallengeName)) throw fail(403, 'MFA is required for emergency access.');
        const username = result.ChallengeParameters?.USER_ID_FOR_SRP || result.ChallengeParameters?.USERNAME || body.email;
        if (result.ChallengeName === 'MFA_SETUP') {
          const setup = await cognito('AssociateSoftwareToken', { Session: result.Session });
          return { challenge: 'MFA_SETUP', username, session: setup.Session, secret: setup.SecretCode };
        }
        return { challenge: result.ChallengeName, username, session: result.Session };
      }
      if (route === '/auth/mfa') {
        if (!['MFA_SETUP', 'SOFTWARE_TOKEN_MFA'].includes(body.challenge) || !/^\d{6}$/.test(body.code || '') || typeof body.session !== 'string' || body.session.length > 4096 || typeof body.username !== 'string' || body.username.length > 254) throw fail(400, 'Enter a fresh six-digit authenticator code.');
        let session = body.session;
        if (body.challenge === 'MFA_SETUP') {
          const verified = await cognito('VerifySoftwareToken', { Session: session, UserCode: body.code });
          if (verified.Status !== 'SUCCESS') throw fail(400, 'Authenticator verification failed.');
          session = verified.Session;
        }
        const result = await cognito('RespondToAuthChallenge', { ClientId: env.client, ChallengeName: body.challenge, Session: session,
          ChallengeResponses: { USERNAME: body.username, ...(body.challenge === 'SOFTWARE_TOKEN_MFA' ? { SOFTWARE_TOKEN_MFA_CODE: body.code } : {}) } });
        if (!result.AuthenticationResult?.AccessToken) throw fail(403, 'MFA sign-in did not complete.');
        return { token: result.AuthenticationResult.AccessToken };
      }
      throw fail(404, 'Page not found.');
    }
    const actor = await authenticated(event);
    if (route === '/api/status') {
      const { config, state } = await snapshotState();
      return { snapshots: state.snapshots, latest: state.latest, liveEnabled: env.enabled && config.DATABASE_RECOVERY_LIVE_ENABLED === 'true', progress: await progress() };
    }
    if (route === '/api/prepare') {
      const { config, state } = await snapshotState();
      if (!env.enabled || config.DATABASE_RECOVERY_LIVE_ENABLED !== 'true') throw fail(409, 'Live recovery remains disabled until the isolated rehearsal is accepted.');
      if (await store.get('RECOVERY#ACTIVE')) throw fail(409, 'A recovery is active or needs operator review.');
      const point = state.snapshots.find(s => s.id === body.snapshot && s.ready);
      if (!point) throw fail(409, 'Choose an available recovery point.');
      const request = crypto.randomUUID();
      await store.put('CONFIRM#' + request, { actor: actor.id, point: point.id, time: point.createdAt, host: config.DB_HOST, expires: seconds() + 300 });
      return { request, time: point.createdAt, shownAt: new Date(now()).toISOString(), warning: 'All normal work since this time may be lost. Permissions and consent must match the current database, or recovery stops before cutover.' };
    }
    if (route === '/api/start') {
      if (!uuid.test(body.request || '') || body.acknowledge !== true) throw fail(400, 'Review and acknowledge the data-loss warning.');
      const selected = await store.get('CONFIRM#' + body.request);
      if (!selected || selected.actor !== actor.id || selected.expires < seconds() || selected.time !== body.confirmedTime) throw fail(409, 'Confirmation expired. Review the recovery point again.');
      const { config, state } = await snapshotState();
      if (!env.enabled || config.DATABASE_RECOVERY_LIVE_ENABLED !== 'true' || config.DB_HOST !== selected.host || !state.snapshots.some(s => s.id === selected.point && s.ready && s.createdAt === selected.time)) throw fail(409, 'Recovery configuration changed. Review again.');
      return coordinatedStart({ request: body.request, mode: 'snapshot', ...selected });
    }
    if (route === '/api/progress') return { progress: await progress() };
    throw fail(404, 'Page not found.');
  }
  return async event => {
    if (!event.requestContext) {
      try { return await internal(event); } catch (error) { return { ok: false, status: error.status || 503, message: event.action?.startsWith('website-') && error.status ? error.message : 'Emergency access synchronization failed. No website access change was committed.' }; }
    }
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" };
    try {
      const result = await http(event);
      if (result.html) return { statusCode: 200, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' }, body: result.html };
      return { statusCode: 200, headers, body: JSON.stringify(result) };
    } catch (error) {
      return { statusCode: error.status || 503, headers, body: JSON.stringify({ error: error.status ? error.message : 'Emergency service could not complete the request. Check details or retry later. A requested restore may still be running.' }) };
    }
  };
}
module.exports = { createHandler };
