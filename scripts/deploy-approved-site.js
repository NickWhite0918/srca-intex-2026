'use strict';
// Fixed Linux CI release runner. Run only after approval of the exact GitHub diff.
// No shell interpolation or new npm dependencies; AWS CLI uses the job's OIDC credentials.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');
const execute = promisify(execFile);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const region = 'us-east-2', environmentName = 'srca-intex-web', application = 'srca-intex';
const bucket = 'elasticbeanstalk-us-east-2-024505387065';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

async function command(file, args, options = {}) {
  try {
    return (await execute(file, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...options })).stdout;
  } catch (error) {
    // Child-process errors can contain their output. Never print DB credentials or provider tokens.
    const code=String(error.stderr||'').match(/An error occurred \(([A-Za-z0-9_.-]+)\)/)?.[1];
    const detail=file==='aws'&&args[0]==='rds'?String(error.stderr||'').replace(/[\r\n]+/g,' ').slice(0,600):code||'';
    throw new Error(`${file} ${args.slice(0,file==='aws'?2:1).join(' ')} failed${detail?' ('+detail+')':''}; deployment stopped.`);
  }
}
async function aws(service, operation, ...args) {
  const output = await command('aws', [service, operation, ...args, '--region', region, '--output', 'json', '--no-cli-pager']);
  return output.trim() ? JSON.parse(output) : {};
}
async function github(resource, env) {
  const response = await fetch(`https://api.github.com/repos/NickWhite0918/srca-intex-2026/${resource}`, {
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000)
  });
  assert(response.ok, `GitHub verification failed (${response.status}).`);
  return response.json();
}
function validateArchive(names, root) {
  for (const name of names) {
    const relative = path.relative(root, path.resolve(root, name));
    assert(name && !name.includes('\\') && !name.includes('\0') && !path.isAbsolute(name) &&
      relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative), 'Invalid bundle path.');
  }
}
async function waitForTunnel(child, port) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null || child.signalCode) throw new Error('Private database tunnel exited.');
    const connected = await new Promise(resolve => {
      const socket = net.connect({ host: '127.0.0.1', port });
      const finish = value => { socket.destroy(); resolve(value); };
      socket.once('connect', () => finish(true)); socket.once('error', () => finish(false));
      socket.setTimeout(1000, () => finish(false));
    });
    if (connected) return;
    await pause(1000);
  }
  throw new Error('Private database tunnel did not start.');
}
async function freePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}
async function stopTunnel(child,ops,sessionId) {
  let remoteError;
  if(sessionId){
    try{await ops.aws('ssm','terminate-session','--session-id',sessionId);}
    catch(error){if(!error.message.includes('ValidationException'))remoteError=error;}
  }
  if (!child?.pid || child.exitCode !== null || child.signalCode) {if(remoteError)throw remoteError;return;}
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  let timer;
  try {
    const stopped = await Promise.race([exited.then(() => true), new Promise(resolve => { timer = setTimeout(() => resolve(false), 10000); })]);
    if (!stopped) { child.kill('SIGKILL'); await exited; }
  } finally { clearTimeout(timer); if(remoteError)throw remoteError; }
}
async function migrate(bundle, version, ops, env) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-approved-'));
  let tunnel, dbEnv, sessionId;
  try {
    const names = (await command('unzip', ['-Z1', bundle])).trim().split(/\r?\n/);
    validateArchive(names, root);
    await command('unzip', ['-q', bundle, '-d', root]);
    // Install before obtaining the owner password. Dependencies never receive it via install scripts.
    const installEnv = { ...env }; delete installEnv.GH_TOKEN;
    await command('npm', ['ci', '--omit=dev', '--ignore-scripts'], { cwd: root, env: installEnv });
    const stack = await ops.aws('cloudformation', 'describe-stacks', '--stack-name', 'srca-intex-core');
    const outputs = Object.fromEntries(stack.Stacks[0].Outputs.map(row => [row.OutputKey, row.OutputValue]));
    const options = await ops.aws('elasticbeanstalk', 'describe-configuration-settings', '--application-name', application, '--environment-name', environmentName);
    const effective = options.ConfigurationSettings.find(item => item.DeploymentStatus === 'deployed') || (
      options.ConfigurationSettings.length === 1 && !options.ConfigurationSettings[0].DeploymentStatus ? options.ConfigurationSettings[0] : null);
    assert(effective, 'Live database settings could not be verified.');
    const setting = key => effective.OptionSettings.find(option =>
      option.Namespace === 'aws:elasticbeanstalk:application:environment' && option.OptionName === key)?.Value;
    assert(setting('DATABASE_RECOVERY_MAINTENANCE') !== 'true', 'Database recovery has paused updates.');
    const host = setting('DB_HOST');
    assert(typeof host === 'string' && host.endsWith('.us-east-2.rds.amazonaws.com'), 'Unexpected database host.');
    if (host !== outputs.DatabaseHost) {
      const id = host.split('.')[0];
      assert(/^srca-portal-live-[a-f0-9]{24}$/.test(id), 'Unexpected recovered database host.');
      const { DBInstances: [active] } = await ops.aws('rds', 'describe-db-instances', '--db-instance-identifier', id);
      assert(active?.Endpoint?.Address === host && !active.PubliclyAccessible && active.StorageEncrypted &&
        active.TagList?.some(tag => tag.Key === 'SRCARecoveryRoot' && tag.Value === outputs.DatabaseHost.split('.')[0]),
      'Active database is outside the approved project recovery set.');
    }
    const resources = await ops.aws('elasticbeanstalk', 'describe-environment-resources', '--environment-name', environmentName);
    const instances = resources.EnvironmentResources.Instances;
    assert(instances.length === 1, 'Expected existing single-instance deployment.');
    const port = await freePort();
    tunnel = spawn('aws', ['ssm', 'start-session', '--region', region, '--target', instances[0].Id,
      '--document-name', 'AWS-StartPortForwardingSessionToRemoteHost', '--parameters',
      JSON.stringify({ host: [host], portNumber: ['5432'], localPortNumber: [String(port)] })], { stdio: ['ignore','pipe','ignore'], env: installEnv });
    let tunnelOutput='';tunnel.stdout.on('data',data=>{tunnelOutput=(tunnelOutput+data).slice(-4096);sessionId=tunnelOutput.match(/SessionId:\s*([A-Za-z0-9-]+)/)?.[1]||sessionId;});
    // Attach immediately so a missing executable cannot become an unhandled process error.
    let tunnelError; tunnel.on('error', error => { tunnelError = error; });
    assert(tunnel.pid, 'Private database tunnel could not start.');
    await waitForTunnel(tunnel, port);
    assert(!tunnelError, 'Private database tunnel failed.');
    const secret = await ops.aws('secretsmanager', 'get-secret-value', '--secret-id', outputs.OwnerPasswordArn);
    dbEnv = { ...installEnv, DB_HOST: '127.0.0.1', DB_PORT: String(port), DB_NAME: 'srca', DB_USER: 'srca_owner',
      DB_PASSWORD: secret.SecretString, DB_SSL: 'true', DB_TLS_SERVER_NAME: host, NODE_ENV: 'development',
      SESSION_SECRET: 'migration-process-only-placeholder-0123456789', MFA_ENCRYPTION_KEY: '0'.repeat(64) };
    secret.SecretString = undefined; delete dbEnv.DATABASE_URL;
    const probe = "const{loadConfig}=require('./src/config'),{createDatabase}=require('./src/db');(async()=>{const db=createDatabase(loadConfig());try{console.log((await db.migrate.list())[1].length)}finally{await db.destroy()}})().catch(()=>process.exit(1));";
    const pendingText = (await command(process.execPath, ['-e', probe], { cwd: root, env: dbEnv })).trim();
    assert(/^\d+$/.test(pendingText), 'Could not determine pending migrations.');
    const pending = Number(pendingText);
    assert(Number.isSafeInteger(pending) && pending >= 0, 'Could not determine pending migrations.');
    if (pending) {
      const snapshot = `srca-pre-${version}`;
      await ops.aws('rds', 'create-db-snapshot', '--db-instance-identifier', host.split('.')[0], '--db-snapshot-identifier', snapshot);
      // Keep the original bounded 20-minute snapshot wait; never migrate until available.
      let available = false;
      for (let attempt = 0; attempt < 60; attempt++) {
        const result = await ops.aws('rds', 'describe-db-snapshots', '--db-snapshot-identifier', snapshot);
        const status = result.DBSnapshots[0]?.Status;
        if (status === 'available') { available = true; break; }
        assert(!['failed', 'deleted', 'deleting'].includes(status), 'Pre-migration snapshot failed.');
        await ops.sleep(20000);
      }
      assert(available, 'Pre-migration snapshot did not become available.');
      ops.log('Pre-migration snapshot available:', snapshot);
      const script = "const{loadConfig}=require('./src/config'),{createDatabase}=require('./src/db');(async()=>{const config=loadConfig();config.connection.options='-c role=srca_migrators';const db=createDatabase(config);try{const[,done]=await db.migrate.latest();await db.raw('REVOKE ALL ON knex_migrations, knex_migrations_lock FROM srca_app');console.log('Applied migrations:',done.length)}finally{await db.destroy()}})().catch(()=>process.exit(1));";
      const output = await command(process.execPath, ['-e', script], { cwd: root, env: dbEnv });
      ops.log(output.trim());
    }
  } finally {
    if (dbEnv) delete dbEnv.DB_PASSWORD;
    await stopTunnel(tunnel,ops,sessionId);
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function deployApproved(env = process.env, overrides = {}) {
  const ops = { aws, github: resource => github(resource, env), sleep: pause, log: console.log,
    read: filename => fs.readFile(filename), migrate, now: Date.now,
    readiness: async () => {
      const response = await fetch('https://srca.3-06.is404.net/readyz', { signal: AbortSignal.timeout(20000) });
      assert(response.ok && (await response.json()).status === 'ready', 'Live readiness check failed.');
    }, ...overrides };
  const source = env.SOURCE_SHA, proposal = env.PROPOSAL;
  assert(/^[a-f0-9]{40}$/.test(source || '') && /^[1-9][0-9]*$/.test(proposal || ''), 'Invalid release inputs.');
  assert(/^[a-f0-9]{64}$/.test(env.BUNDLE_SHA256 || ''), 'Missing bundle checksum.');
  const verifyMain = async () => assert((await ops.github('git/ref/heads/main')).object.sha === source, 'Main changed; release superseded.');
  await verifyMain();
  const pr = await ops.github(`pulls/${proposal}`);
  assert(pr.merged && pr.merge_commit_sha === source && pr.head.ref.startsWith('ai/site-'), 'Proposal does not match approved source.');
  const describe = async () => (await ops.aws('elasticbeanstalk', 'describe-environments', '--environment-names', environmentName)).Environments[0];
  const environment = await describe();
  assert(environment.Status === 'Ready', 'Another environment update is running.');
  const bundle = path.resolve('artifacts/srca-beanstalk.zip');
  const checksum = digest(await ops.read(bundle));
  assert(checksum === env.BUNDLE_SHA256, 'Bundle checksum mismatch.');
  const version = `site-pr${proposal}-${source.slice(0, 10)}-${Math.floor(ops.now() / 1000)}`;
  const key = `srca/${version}.zip`;
  await ops.aws('s3api', 'put-object', '--bucket', bucket, '--key', key, '--body', bundle);
  const verifyDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'srca-bundle-'));
  try {
    const downloaded = path.join(verifyDirectory, 'source.zip');
    await ops.aws('s3api', 'get-object', '--bucket', bucket, '--key', key, downloaded);
    assert(digest(await ops.read(downloaded)) === checksum, 'Uploaded bundle checksum mismatch.');
  } finally { await fs.rm(verifyDirectory, { recursive: true, force: true }); }
  ops.log('Previous version:', environment.VersionLabel, 'New version:', version, 'Bundle SHA256:', checksum);
  await ops.migrate(bundle, version, ops, env);
  await verifyMain();
  await ops.aws('elasticbeanstalk', 'create-application-version', '--application-name', application, '--version-label', version,
    '--source-bundle', JSON.stringify({ S3Bucket: bucket, S3Key: key }), '--process');
  let processed = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await ops.aws('elasticbeanstalk', 'describe-application-versions', '--application-name', application, '--version-labels', version);
    const status = result.ApplicationVersions[0]?.Status;
    if (status === 'PROCESSED') { processed = true; break; }
    assert(status !== 'FAILED', 'AWS rejected the application version.');
    await ops.sleep(5000);
  }
  assert(processed, 'AWS source processing timed out.');
  await ops.aws('elasticbeanstalk', 'update-environment', '--environment-name', environmentName, '--version-label', version);
  for (let attempt = 0; attempt < 120; attempt++) {
    await ops.sleep(10000);
    const live = await describe();
    if (live.Status !== 'Ready') continue;
    assert(live.VersionLabel === version && live.Health === 'Green', 'Deployment unhealthy; use recorded previous version for operator rollback.');
    const result = await ops.aws('elasticbeanstalk', 'describe-environment-resources', '--environment-name', environmentName);
    const instances = result.EnvironmentResources.Instances;
    assert(instances.length, 'No deployed instances found.');
    const credits = await ops.aws('ec2', 'describe-instance-credit-specifications', '--instance-ids', ...instances.map(instance => instance.Id));
    assert(credits.InstanceCreditSpecifications.length === instances.length && credits.InstanceCreditSpecifications.every(row => row.CpuCredits === 'standard'), 'Check CPU credit setting before accepting release.');
    await ops.readiness();
    ops.log('Deployed and healthy:', version);
    return version;
  }
  throw new Error('Deployment did not become healthy in time; inspect AWS before retrying.');
}

if (require.main === module) deployApproved().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { deployApproved, validateArchive, stopTunnel, aws, freePort, waitForTunnel };
