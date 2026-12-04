const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const { Client } = require('pg');
const crypto = require('node:crypto');
const { createSiteGithub } = require('./site-github');

const snapshotId = /^(?:rds:)?[a-z0-9][a-z0-9-]{0,254}$/;
const resourceId = /^db-[A-Z0-9]+$/;
const restoreTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const messages = {
  invalid: [400, 'This recovery request is invalid. Refresh the page and try again.'],
  snapshot_unavailable: [409, 'That snapshot is no longer available. Choose a current snapshot.'],
  restore_exists: [409, 'A recovery copy already exists. Wait for it or remove it before starting another restore.'],
  target_changed: [409, 'The recovery copy has changed. Refresh and review its status before trying again.'],
  target_busy: [409, 'The recovery copy is still changing. Refresh and try again when it is ready.'],
  capacity: [503, 'AWS could not allocate a recovery copy. Check the project’s RDS capacity or budget.'],
  verification: [503, 'The recovered database could not be verified. Check that the restore is ready and the runtime credentials match that recovery point.'],
  unavailable: [503, 'Database recovery is temporarily unavailable. Refresh to check the status before retrying.'],
  live_busy: [409, 'A live restore is already queued or running. Check its status before starting another.'],
  live_unavailable: [503, 'Live recovery could not be started or confirmed. Refresh to check for an existing request before retrying.'],
};

function recoveryError(code) {
  const [status, message] = messages[code] || messages.unavailable;
  return Object.assign(new Error(message), { status, recoveryError: true });
}

function createRecovery(config, client = config.databaseRecoveryFunction
  ? new LambdaClient({ region: config.awsRegion, maxAttempts: 1 }) : null) {
  if (!client) return null;
  async function invoke(input) {
    let result;
    try {
      const response = await client.send(new InvokeCommand({
        FunctionName: config.databaseRecoveryFunction,
        Payload: Buffer.from(JSON.stringify(input)),
      }), { abortSignal: AbortSignal.timeout(32000) });
      if (response.FunctionError) throw new Error('Recovery function failed');
      result = JSON.parse(Buffer.from(response.Payload).toString());
    } catch {
      throw recoveryError('unavailable');
    }
    if (!result?.ok) throw recoveryError(result?.code);
    return result;
  }
  return {
    status: () => invoke({ action: 'status', host: config.connection.host }),
    restore: snapshot => invoke({ action: 'restore', snapshot }),
    latest: time => invoke({ action: 'latest', time }),
    remove: target => invoke({ action: 'remove', target }),
    candidate: async request => (await invoke({ action: 'candidate', request, host: config.connection.host })).candidate,
    async verify(target, request) {
      const copy = request
        ? (await invoke({ action: 'candidate', request, host: config.connection.host })).candidate
        : (await invoke({ action: 'status', host: config.connection.host })).target;
      if (copy?.resource !== target) throw recoveryError('target_changed');
      const source = config.connection;
      const host = copy.endpoint;
      if (!copy.endpoint || !source.ssl?.rejectUnauthorized || !source.host || source.connectionString
        || !/^[a-z0-9.-]+\.rds\.amazonaws\.com$/.test(host) || host === source.host) {
        throw recoveryError('verification');
      }
      const reader = new Client({
        ...source, host, ssl: { ...source.ssl, servername: host }, connectionTimeoutMillis: 4000,
        statement_timeout: 3000, options: '-c default_transaction_read_only=on',
      });
      try {
        await reader.connect();
        const { rows: [data] } = await reader.query(`
          SELECT (SELECT COUNT(*) FROM public.contacts) AS contacts,
                 (SELECT COUNT(*) FROM public.inquiries) AS inquiries,
                 (SELECT COUNT(*) FROM public.field_entries) AS reports
        `);
        return data;
      } catch {
        throw recoveryError('verification');
      } finally {
        await reader.end().catch(() => {});
      }
    },
  };
}

function createLiveRecovery(config, github = createSiteGithub(config)) {
  if (!config.databaseRecoveryLiveEnabled || !github.configured || !config.connection.host) return null;
  const workflow = '/actions/workflows/database-recovery.yml';
  async function runs(client) {
    const { workflow_runs: recent } = await client(`${workflow}/runs?event=workflow_dispatch&branch=main&per_page=10`);
    return recent;
  }
  async function withGithub(action) {
    try { return await action(await github.client()); }
    catch (error) { throw error.recoveryError ? error : recoveryError('live_unavailable'); }
  }
  return {
    status: () => withGithub(async client => {
      const [latest] = await runs(client);
      return latest ? { status: latest.status, conclusion: latest.conclusion } : null;
    }),
    start: (mode, point, time, options = {}) => withGithub(async client => {
      if ((await runs(client)).some(run => run.status !== 'completed')) throw recoveryError('live_busy');
      await client(`${workflow}/dispatches`, {
        method: 'POST', body: {
          ref: 'main', inputs: {
            request_id: options.request || crypto.randomUUID(), mode, point, recovery_time: time, source_host: config.connection.host,
            ...(options.phase ? { phase: options.phase, verified_resource: options.resource || '' } : {}),
          },
        },
      });
    }),
  };
}

module.exports = { createRecovery, createLiveRecovery, recoveryError, snapshotId, resourceId, restoreTime };
