'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Client } = require('pg');
const { aws, freePort, waitForTunnel, stopTunnel } = require('./deploy-approved-site');

const region = 'us-east-2';
const productionTarget = { application: 'srca-intex', environment: 'srca-intex-web', stack: 'srca-intex-core', database: 'srca', prefix: 'srca-portal-live-', readiness: 'https://srca.3-06.is404.net/readyz' };
const rehearsalTarget = { application: 'srca-intex', environment: 'srca-recovery-rehearsal', stack: 'srca-recovery-rehearsal', database: 'srca_recovery_test', prefix: 'srca-rehearsal-live-' };
const namespace = 'aws:elasticbeanstalk:application:environment';
const maintenance = 'DATABASE_RECOVERY_MAINTENANCE';
const initialHost = /^srca-[a-z0-9-]+\.[a-z0-9-]+\.us-east-2\.rds\.amazonaws\.com$/;
const candidateId = /^srca-(?:portal|rehearsal)-live-[a-f0-9]{24}$/;
const identifier = /^(?:rds:)?[a-z0-9][a-z0-9-]{0,254}$/;
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const timestamp = value => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');
const tags = instance => Object.fromEntries((instance.TagList || []).map(tag => [tag.Key, tag.Value]));
async function probeReadiness(url, fetcher = fetch) {
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    const body = await response.json();
    if (response.ok && body.status === 'ready') return 'ready';
    if ([200, 503].includes(response.status) && body.status === 'maintenance') return 'maintenance';
  } catch { /* Unreachable or malformed responses are never healthy. */ }
  return null;
}

function readInputs(env) {
  const { RECOVERY_REQUEST_ID: request, RECOVERY_MODE: mode, RECOVERY_POINT: point,
    RECOVERY_TIME: time, RECOVERY_SOURCE_HOST: host } = env;
  assert(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(request || ''), 'Invalid recovery request.');
  assert(initialHost.test(host || ''), 'Invalid source endpoint.');
  assert(utc.test(time || '') && timestamp(time) === time, 'Invalid recovery time.');
  assert((mode === 'snapshot' && identifier.test(point || '')) || (mode === 'time' && time === point), 'Invalid recovery point.');
  return { request, mode, point, time, host, target: (env.RECOVERY_REHEARSAL === 'true' ? rehearsalTarget.prefix : productionTarget.prefix) + request.replaceAll('-', '').slice(0, 24) };
}

async function configuredEnvironment(call = aws, target = productionTarget) {
  const { application, environment } = target;
  const result = await call('elasticbeanstalk', 'describe-configuration-settings', '--application-name', application, '--environment-name', environment);
  const deployed = result.ConfigurationSettings.find(item => item.DeploymentStatus === 'deployed') || (
    result.ConfigurationSettings.length === 1 && !result.ConfigurationSettings[0].DeploymentStatus ? result.ConfigurationSettings[0] : null);
  assert(deployed, 'A deployed environment configuration could not be verified.');
  return Object.fromEntries(deployed.OptionSettings.filter(option => option.Namespace === namespace)
    .map(option => [option.OptionName, option.Value]));
}

async function privateConnection(instance, host, user, password, action, call, database = 'srca') {
  const port = await freePort();
  const tunnel = spawn('aws', ['ssm', 'start-session', '--region', region, '--target', instance,
    '--document-name', 'AWS-StartPortForwardingSessionToRemoteHost', '--parameters',
    JSON.stringify({ host: [host], portNumber: ['5432'], localPortNumber: [String(port)] })],
  { stdio: ['ignore', 'pipe', 'ignore'] });
  let sessionId, output = '', spawnFailed = false;
  tunnel.on('error', () => { spawnFailed = true; });
  tunnel.stdout.on('data', chunk => {
    output = (output + chunk).slice(-4096);
    sessionId = output.match(/SessionId:\s*([A-Za-z0-9-]+)/)?.[1] || sessionId;
  });
  let client;
  try {
    assert(tunnel.pid, 'Private database tunnel could not start.');
    await waitForTunnel(tunnel, port);
    assert(!spawnFailed, 'Private database tunnel failed.');
    client = new Client({
      host: '127.0.0.1', port, database, user, password, connectionTimeoutMillis: 8000, statement_timeout: 120000,
      ssl: { rejectUnauthorized: true, servername: host, ca: fs.readFileSync(path.join(__dirname, '../infra/certs/global-bundle.pem'), 'utf8') },
    });
    await client.connect();
    return await action(client);
  } finally {
    if (client) await client.end().catch(() => {});
    await stopTunnel(tunnel, { aws: call }, sessionId);
  }
}

// A restore may lose newer work, but it must not revive permissions, withdrawn consent or
// unpublished media. These hashes are only compared in memory; they are never printed.
const protectedTables = {
  staff_users: "to_jsonb(t) - 'failed_attempts' - 'locked_until' - 'mfa_last_counter'",
  staff_roles: 'to_jsonb(t)',
  contact_access: 'to_jsonb(t)',
  contacts: "jsonb_build_array(t.id,t.owner_id,t.auto_email_enabled,t.auto_sms_enabled,t.sms_consent_at,t.sms_opted_out_at)",
  field_entries: 'jsonb_build_array(t.id,t.status)',
  published_content: "jsonb_build_array(t.id,t.published_revision_id)",
  consents: 'to_jsonb(t)',
  story_consents: 'to_jsonb(t)',
  asset_consents: 'to_jsonb(t)',
  entry_consent: 'to_jsonb(t)',
  message_suppressions: 'to_jsonb(t)',
  communication_settings: 'to_jsonb(t)',
  customer_message_settings: 'to_jsonb(t)',
};

async function databaseFingerprint(client, ownTransaction = true) {
  if (ownTransaction) await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const { rows } = await client.query('SELECT name FROM public.knex_migrations ORDER BY name');
    const state = { migrations: rows.map(row => row.name), protections: {}, counters: [] };
    for (const [name, expression] of Object.entries(protectedTables)) {
      const table = name === 'published_content' ? 'content_items' : name;
      // New, private business activity is reversible. Existing ownership or publication changes are not.
      const where = {
        contacts: 'WHERE t.owner_id IS NOT NULL OR t.sms_consent_at IS NOT NULL OR t.sms_opted_out_at IS NOT NULL OR t.auto_email_enabled OR t.auto_sms_enabled',
        field_entries: "WHERE t.status = 'approved'",
        published_content: 'WHERE t.published_revision_id IS NOT NULL',
      }[name] || '';
      const { rows: hashes } = await client.query(`
        SELECT encode(sha256(convert_to(data::text,'UTF8')), 'hex') AS digest
        FROM (SELECT ${expression} AS data FROM public.${table} t ${where}) protected ORDER BY digest
      `);
      state.protections[name] = crypto.createHash('sha256').update(hashes.map(row => row.digest).join('')).digest('hex');
    }
    state.counters = (await client.query('SELECT id, mfa_last_counter FROM public.staff_users')).rows;
    return state;
  } finally { if (ownTransaction) await client.query('ROLLBACK'); }
}

async function prepareCandidate(client, source) {
  await client.query('BEGIN');
  try {
    await client.query('TRUNCATE public.sessions');
    await client.query('UPDATE public.staff_invitations SET revoked_at=now() WHERE accepted_at IS NULL AND revoked_at IS NULL');
    await client.query('UPDATE public.staff_password_resets SET revoked_at=now() WHERE used_at IS NULL AND revoked_at IS NULL');
    for (const staff of source.counters) {
      await client.query('UPDATE public.staff_users SET mfa_last_counter=GREATEST(mfa_last_counter,$1) WHERE id=$2', [staff.mfa_last_counter, staff.id]);
    }
    await client.query("UPDATE public.notification_outbox SET status='skipped',last_error='Review after database recovery.' WHERE status='pending'");
    await client.query("UPDATE public.customer_message_outbox SET status='unknown',last_error='Check provider history after database recovery.' WHERE status IN ('pending','sending')");
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function restoreCandidate(call, input, active, root, sleep) {
  const candidates = (await call('rds', 'describe-db-instances')).DBInstances
    .filter(db => candidateId.test(db.DBInstanceIdentifier) && tags(db).SRCARecoveryRoot === root);
  assert(!candidates.some(db => tags(db).SRCARecoverySource === active.DBInstanceIdentifier
    && db.DBInstanceIdentifier !== input.target), 'A different recovery candidate already exists for this database.');
  const same = candidates.find(db => db.DBInstanceIdentifier === input.target);
  if (!same) {
    const groups = active.VpcSecurityGroups.map(group => group.VpcSecurityGroupId);
    assert(groups.length === 1 && active.DBSubnetGroup.DBSubnetGroupName, 'Expected one approved private database security group.');
    const options = {
      DBInstanceClass: 'db.t4g.micro', AllocatedStorage: 20, DBSubnetGroupName: active.DBSubnetGroup.DBSubnetGroupName,
      VpcSecurityGroupIds: groups, PubliclyAccessible: false, MultiAZ: false, DeletionProtection: true,
      BackupRetentionPeriod: 1, CopyTagsToSnapshot: true,
      Tags: [
        { Key: 'Project', Value: 'srca-intex' }, { Key: 'SRCARecoveryRoot', Value: root },
        { Key: 'SRCARecoverySource', Value: active.DBInstanceIdentifier }, { Key: 'SRCARecoveryPoint', Value: input.time },
        { Key: 'SRCARecoveryRequest', Value: input.request },
      ],
    };
    if (input.mode === 'snapshot') {
      const kind = input.point.startsWith('rds:') ? 'automated' : 'manual';
      assert(input.point.startsWith(kind === 'automated' ? `rds:${active.DBInstanceIdentifier}-` : 'srca-pre-'), 'Snapshot is outside the project backup set.');
      const { DBSnapshots: [snapshot] } = await call('rds', 'describe-db-snapshots', '--db-snapshot-identifier', input.point, '--snapshot-type', kind);
      assert(snapshot?.DBInstanceIdentifier === active.DBInstanceIdentifier && snapshot.Engine === 'postgres' &&
        snapshot.AllocatedStorage === 20 && snapshot.Encrypted && snapshot.Status === 'available' && timestamp(snapshot.SnapshotCreateTime) === input.time,
      'The approved snapshot is no longer available for the active database.');
      await call('rds', 'restore-db-instance-from-db-snapshot', '--cli-input-json',
        JSON.stringify({ ...options, DBInstanceIdentifier: input.target, DBSnapshotIdentifier: input.point }));
    } else {
      const { DBInstanceAutomatedBackups: backups } = await call('rds', 'describe-db-instance-automated-backups',
        '--db-instance-identifier', active.DBInstanceIdentifier);
      const window = backups.find(backup => backup.DbiResourceId === active.DbiResourceId)?.RestoreWindow;
      assert(window?.EarliestTime && window?.LatestTime && Date.parse(window.EarliestTime) <= Date.parse(input.time)
        && Date.parse(input.time) <= Date.parse(window.LatestTime), 'The approved time is outside the current recovery window.');
      await call('rds', 'restore-db-instance-to-point-in-time', '--cli-input-json',
        JSON.stringify({ ...options, SourceDBInstanceIdentifier: active.DBInstanceIdentifier, TargetDBInstanceIdentifier: input.target, RestoreTime: input.time }));
    }
  } else assert(tags(same).SRCARecoveryRequest === input.request && tags(same).SRCARecoveryPoint === input.time &&
    tags(same).SRCARecoverySource === active.DBInstanceIdentifier, 'The recovery identifier already exists with different inputs.');

  for (let tries = 0; tries < 75; tries++) {
    const { DBInstances: [db] } = await call('rds', 'describe-db-instances', '--db-instance-identifier', input.target);
    if (db?.DBInstanceStatus === 'available') {
      assert(!db.PubliclyAccessible && db.StorageEncrypted && db.AllocatedStorage === 20 && db.Engine === 'postgres'
        && db.BackupRetentionPeriod > 0 && db.DeletionProtection && initialHost.test(db.Endpoint?.Address || '')
        && db.Endpoint.Address.split('.')[0] === input.target && tags(db).SRCARecoveryRequest === input.request,
      'Recovered instance did not meet its private configuration checks.');
      return db.Endpoint.Address;
    }
    assert(!['failed', 'incompatible-restore', 'incompatible-network', 'deleting'].includes(db?.DBInstanceStatus), 'RDS could not restore the selected point.');
    await sleep(20000);
  }
  throw new Error('RDS did not finish the restore within the recovery window.');
}

async function recoverLive(env = process.env, overrides = {}) {
  const target = env.RECOVERY_REHEARSAL === 'true' ? rehearsalTarget : productionTarget;
  const { environment, database } = target;
  const input = readInputs(env);
  const call = overrides.aws || aws;
  const sleep = overrides.sleep || pause;
  const connect = (...args) => (overrides.connect || privateConnection)(...args, database);
  const log = overrides.log || console.log;
  let readinessUrl = target.readiness;
  const readyStatus = overrides.readiness || (() => probeReadiness(readinessUrl));
  const stack = await call('cloudformation', 'describe-stacks', '--stack-name', target.stack);
  if (target === rehearsalTarget) {
    const labels = Object.fromEntries((stack.Stacks[0].Tags || []).map(row => [row.Key, row.Value]));
    assert(labels.Project === 'srca-intex' && labels.Purpose === 'RecoveryRehearsal' && Date.parse(labels.ExpiresAt) > Date.now() && Date.parse(labels.ExpiresAt) <= Date.now()+3*3600000, 'Rehearsal authorization expired or is missing.');
    const site = (await call('elasticbeanstalk','describe-environments','--environment-names',environment)).Environments[0];
    assert(site?.CNAME?.startsWith('srca-recovery-rehearsal.') && site.CNAME.endsWith('.elasticbeanstalk.com'), 'Unexpected rehearsal website.');
    readinessUrl = 'http://' + site.CNAME + '/readyz';
  }
  const outputs = Object.fromEntries(stack.Stacks[0].Outputs.map(row => [row.OutputKey, row.OutputValue]));
  assert(initialHost.test(outputs.DatabaseHost || ''), 'Project database identity could not be verified.');
  const root = outputs.DatabaseHost.split('.')[0];
  const settings = () => configuredEnvironment(call, target);
  const current = await settings();
  assert(current.DB_HOST === input.host && current.DB_USER === 'srca_app' && current.DB_NAME === database
    && current.DB_SSL === 'true' && !current.DATABASE_URL && !current.DB_TLS_SERVER_NAME &&
    current.DATABASE_RECOVERY_LIVE_ENABLED === 'true' && current[maintenance] !== 'true',
  'The live configuration changed or automatic recovery is not enabled.');
  const { DBInstances: [original] } = await call('rds', 'describe-db-instances', '--db-instance-identifier', input.host.split('.')[0]);
  assert(original?.Endpoint?.Address === input.host && !original.PubliclyAccessible && original.AllocatedStorage === 20 && original.Engine === 'postgres' && original.StorageEncrypted &&
    (input.host === outputs.DatabaseHost || (candidateId.test(original.DBInstanceIdentifier) && tags(original).SRCARecoveryRoot === root)),
  'The current endpoint is not an approved project database.');

  log('Restoring the selected recovery point in RDS.');
  const newHost = await restoreCandidate(call, input, original, root, sleep);
  const describe = async () => (await call('elasticbeanstalk', 'describe-environments', '--environment-names', environment)).Environments[0];
  const singleInstance = async () => {
    const { EnvironmentResources: { Instances: instances } } = await call('elasticbeanstalk', 'describe-environment-resources', '--environment-name', environment);
    assert(instances.length === 1, 'Automated cutover requires the deployed single-instance topology.');
    return instances[0].Id;
  };
  const initial = await describe();
  assert(initial.Status === 'Ready' && (await settings()).DB_HOST === input.host, 'Another deployment changed the live environment.');
  await singleInstance();
  const wait = async (host, freeze) => {
    for (let tries = 0; tries < 36; tries++) {
      const state = await describe();
      const applied = state.Status === 'Ready' ? await settings() : null;
      if (applied?.DB_HOST === host && applied[maintenance] === String(freeze) &&
        state.VersionLabel === initial.VersionLabel && await readyStatus() === (freeze ? 'maintenance' : 'ready')) return;
      await sleep(10000);
    }
    throw new Error('Environment did not reach the expected recovery state.');
  };
  const update = async (host, freeze) => {
    await call('elasticbeanstalk', 'update-environment', '--environment-name', environment, '--option-settings',
      JSON.stringify([{ Namespace: namespace, OptionName: 'DB_HOST', Value: host },
        { Namespace: namespace, OptionName: maintenance, Value: String(freeze) }]));
    await wait(host, freeze);
  };

  let frozen = false;
  let opening = false;
  try {
    frozen = true;
    await update(input.host, true);
    const instance = await singleInstance();
    const { SecretString: owner } = await call('secretsmanager', 'get-secret-value', '--secret-id', outputs.OwnerPasswordArn);
    const { SecretString: runtime } = await call('secretsmanager', 'get-secret-value', '--secret-id', outputs.RuntimePasswordArn);
    assert(owner && runtime, 'Private database authentication was unavailable.');
    log('Verifying protected source state over the private connection.');
    await connect(instance, input.host, 'srca_owner', owner, async sourceClient => {
    await sourceClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    try {
      await sourceClient.query("SET LOCAL lock_timeout = '5s'");
      const {rows: tables} = await sourceClient.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
      assert(tables.length, 'No source tables could be fenced.');
      await sourceClient.query('LOCK TABLE ' + tables.map(row=>'public.\"'+row.tablename.replaceAll('\"','\"\"')+'\"').join(',') + ' IN SHARE MODE');
      const sourceState = await databaseFingerprint(sourceClient, false);
    const recoveredState = await connect(instance, newHost, 'srca_owner', owner, databaseFingerprint, call);
    assert.deepEqual(recoveredState.migrations, sourceState.migrations, 'Restored schema needs reconciliation with the deployed app.');
    if (JSON.stringify(recoveredState.protections) !== JSON.stringify(sourceState.protections)) {
      throw new Error('Restored permissions, consent, publication or communications settings need reconciliation.');
    }
    await connect(instance, newHost, 'srca_app', runtime, client => client.query('SELECT id FROM public.staff_users LIMIT 1'), call);
    await connect(instance, newHost, 'srca_owner', owner, client => prepareCandidate(client, sourceState), call);
    log('Recovered database passed validation. Switching the app while it is in maintenance.');
    await update(newHost, true);
    await connect(await singleInstance(), newHost, 'srca_app', runtime, client => client.query('SELECT 1'), call);
    // After the reopen request is issued, never automatically undo potentially accepted new writes.
    opening = true;
    await update(newHost, false);
    log('Live recovery completed. The previous database was retained.');
    } finally { await sourceClient.query('ROLLBACK'); }
    }, call);
  } catch (error) {
    // Phase names are safe evidence; never print pg errors or protected comparison values.
    if (error.message === 'Restored permissions, consent, publication or communications settings need reconciliation.') log('Recovery validation stopped: protected state differs.');
    if (frozen && !opening) {
      const state = await describe();
      if (state.Status === 'Ready' && state.VersionLabel === initial.VersionLabel) {
        await update(input.host, false);
        throw new Error('Recovery stopped before reopening the restored database. The original database was reconnected.');
      }
    }
    throw new Error('Recovery could not confirm a safe final state. Check the Beanstalk configuration before reopening or retrying.');
  }
}

async function runRecovery(env = process.env) {
  const fault = env.RECOVERY_REHEARSAL_FAULT || 'none';
  assert(['none', 'lost-reopen'].includes(fault), 'Invalid rehearsal fault.');
  assert(fault === 'none' || env.RECOVERY_REHEARSAL === 'true', 'Fault injection is restricted to the synthetic rehearsal.');
  return recoverLive(env, fault === 'none' ? {} : { aws: async (service, operation, ...args) => {
    const result = await aws(service, operation, ...args);
    if (service === 'elasticbeanstalk' && operation === 'update-environment') {
      const options = JSON.parse(args.at(-1));
      if (options.some(o => o.OptionName === 'DB_HOST' && /^srca-rehearsal-live-/.test(o.Value)) && options.some(o => o.OptionName === maintenance && o.Value === 'false')) throw Error('Synthetic response loss after AWS accepted reopening.');
    }
    return result;
  } });
}
if (require.main === module) runRecovery().catch(error => {
  // Assertions and pg errors may hold protected comparison values or connection information.
  console.error(error.code ? 'A recovery check failed before completion. Review the operator runbook.' : error.message);
  process.exitCode = 1;
});
module.exports = { recoverLive, readInputs, databaseFingerprint, prepareCandidate, privateConnection, probeReadiness, runRecovery };
