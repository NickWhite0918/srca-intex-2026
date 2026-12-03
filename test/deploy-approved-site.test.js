const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { deployApproved, validateArchive } = require('../scripts/deploy-approved-site');

function fixture(options = {}) {
  const calls = [], bytes = Buffer.from('synthetic release bundle'), source = 'a'.repeat(40);
  const env = { SOURCE_SHA: source, PROPOSAL: '99', BUNDLE_SHA256: crypto.createHash('sha256').update(bytes).digest('hex') };
  let version, mainReads = 0, deploying = false;
  const ops = {
    now: () => 1700000000000, log: () => {}, sleep: async () => {},
    read: async filename => filename.includes('srca-bundle-') && options.badUpload ? Buffer.from('corrupt') : bytes,
    github: async resource => {
      calls.push(resource);
      if (resource.startsWith('git/')) return { object: { sha: ++mainReads > 1 && options.stale ? 'b'.repeat(40) : source } };
      return { merged: true, merge_commit_sha: source, head: { ref: options.wrongBranch ? 'feature/unapproved' : 'ai/site-99' } };
    },
    migrate: async () => { calls.push('migrate'); if (options.migrationFails) throw new Error('Migration failed'); },
    readiness: async () => { calls.push('readyz'); },
    aws: async (service, action, ...args) => {
      calls.push([service, action, ...args]);
      if (action === 'describe-environments') return { Environments: [{ Status: 'Ready', Health: options.unhealthy ? 'Red' : 'Green', VersionLabel: deploying ? version : 'previous' }] };
      if (action === 'create-application-version') { version = args[args.indexOf('--version-label') + 1]; return {}; }
      if (action === 'describe-application-versions') return { ApplicationVersions: [{ Status: options.processingFails ? 'FAILED' : 'PROCESSED' }] };
      if (action === 'update-environment') deploying = true;
      if (action === 'describe-environment-resources') return { EnvironmentResources: { Instances: [{ Id: 'i-synthetic' }] } };
      if (action === 'describe-instance-credit-specifications') return { InstanceCreditSpecifications: [{ CpuCredits: options.unlimited ? 'unlimited' : 'standard' }] };
      return {};
    }
  };
  return { calls, env, ops };
}
const updated = calls => calls.some(call => Array.isArray(call) && call[1] === 'update-environment');
test('approved release preserves verification, migration and version-only deployment ordering', async () => {
  const { calls, env, ops } = fixture();
  const version = await deployApproved(env, ops);
  assert.equal(version, 'site-pr99-aaaaaaaaaa-1700000000');
  const migration = calls.indexOf('migrate'), create = calls.findIndex(call => Array.isArray(call) && call[1] === 'create-application-version');
  assert(migration < create);
  assert.equal(calls.filter(call => call === 'git/ref/heads/main').length, 2);
  const update = calls.find(call => Array.isArray(call) && call[1] === 'update-environment');
  assert.deepEqual(update, ['elasticbeanstalk', 'update-environment', '--environment-name', 'srca-intex-web', '--version-label', version]);
  assert.equal(calls.at(-1), 'readyz');
});
test('wrong approval, corrupt upload, failed migration or changed main never deploys', async () => {
  for (const option of ['wrongBranch', 'badUpload', 'migrationFails', 'stale', 'processingFails']) {
    const { calls, env, ops } = fixture({ [option]: true });
    await assert.rejects(deployApproved(env, ops));
    assert.equal(updated(calls), false, option);
  }
  const { calls, env, ops } = fixture();
  env.SOURCE_SHA = 'not-a-sha; anything';
  await assert.rejects(deployApproved(env, ops), /Invalid release inputs/);
  assert.equal(calls.length, 0);
});
test('unhealthy deployment and unexpected CPU charges cannot be reported as success', async () => {
  for (const option of ['unhealthy', 'unlimited']) {
    const { calls, env, ops } = fixture({ [option]: true });
    await assert.rejects(deployApproved(env, ops));
    assert(!calls.includes('readyz'));
  }
});
test('bundle extraction rejects absolute and escaping paths', () => {
  const root = path.resolve('synthetic-release');
  validateArchive(['src/app.js', 'public/field/'], root);
  for (const name of ['../outside', 'src/../../outside', '/outside', 'src\\..\\outside', 'bad\0name']) {
    assert.throws(() => validateArchive([name], root), /Invalid bundle path/, name);
  }
});

test('release cleanup terminates its remote session even after the local process exits',async()=>{
 const calls=[];const child={pid:12345,exitCode:0};
 const {stopTunnel}=require('../scripts/deploy-approved-site');
 await stopTunnel(child,{aws:async(...args)=>calls.push(args)},'synthetic-session');
 assert.deepEqual(calls,[['ssm','terminate-session','--session-id','synthetic-session']]);
 await stopTunnel(child,{aws:async()=>{throw Error('ValidationException: already closed');}},'synthetic-session');
 await assert.rejects(stopTunnel(child,{aws:async()=>{throw Error('AccessDenied');}},'synthetic-session'),/AccessDenied/);
});
