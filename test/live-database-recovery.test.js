const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recoverLive, readInputs } = require('../scripts/live-database-recovery');
test('readiness recognizes only a real ready response or the exact expected maintenance response',async()=>{
 const {probeReadiness}=require('../scripts/live-database-recovery');
 const response=(status,body)=>async()=>({ok:status===200,status,json:async()=>body});
 assert.equal(await probeReadiness('https://synthetic.invalid',response(200,{status:'ready'})),'ready');
 assert.equal(await probeReadiness('https://synthetic.invalid',response(503,{status:'maintenance'})),'maintenance');
 assert.equal(await probeReadiness('https://synthetic.invalid',response(200,{status:'maintenance'})),'maintenance');
 assert.equal(await probeReadiness('https://synthetic.invalid',response(500,{status:'maintenance'})),null);
 assert.equal(await probeReadiness('https://synthetic.invalid',response(503,{status:'unavailable'})),null);
 assert.equal(await probeReadiness('https://synthetic.invalid',async()=>{throw Error('unreachable');}),null);
});

function fixture({ differs = false, failReopen = false, unreachable = false } = {}) {
  const source = 'srca-original';
  const endpoint = name => `${name}.test.us-east-2.rds.amazonaws.com`;
  const env = {
    RECOVERY_REQUEST_ID: '12345678-1234-4123-8123-123456789abc',
    RECOVERY_SOURCE_HOST: endpoint(source),
    RECOVERY_MODE: 'snapshot',
    RECOVERY_POINT: 'rds:srca-original-2026-12-03-04-22',
    RECOVERY_TIME: '2026-12-03T04:22:00Z',
  };
  const input = readInputs(env);
  const active = {
    DBInstanceIdentifier: source, AllocatedStorage: 20, StorageEncrypted: true, Engine: 'postgres', PubliclyAccessible: false,
    Endpoint: { Address: endpoint(source) }, DBSubnetGroup: { DBSubnetGroupName: 'srca-private' },
    VpcSecurityGroups: [{ VpcSecurityGroupId: 'sg-test' }],
  };
  let candidate, options = {
    DB_HOST: endpoint(source), DB_NAME: 'srca', DB_USER: 'srca_app', DB_SSL: 'true',
    DATABASE_RECOVERY_LIVE_ENABLED: 'true', DATABASE_RECOVERY_MAINTENANCE: 'false',
  };
  const updates = [], operations = [];
  const aws = async (service, action, ...args) => {
    operations.push(action);
    switch (action) {
      case 'describe-stacks': return { Stacks: [{ Outputs: Object.entries({
        DatabaseHost: endpoint(source), OwnerPasswordArn: 'owner', RuntimePasswordArn: 'runtime',
      }).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue })) }] };
      case 'describe-configuration-settings': return { ConfigurationSettings: [{
        DeploymentStatus: 'deployed',
        OptionSettings: Object.entries(options).map(([OptionName, Value]) => ({ OptionName, Value, Namespace: 'aws:elasticbeanstalk:application:environment' })),
      }] };
      case 'describe-db-instances': return { DBInstances: args[1] === source ? [active] : args[1] ? [candidate] : [active, candidate].filter(Boolean) };
      case 'describe-db-snapshots': return { DBSnapshots: [{
        DBInstanceIdentifier: source, SnapshotCreateTime: input.time, AllocatedStorage: 20, Encrypted: true, Status: 'available', Engine: 'postgres',
      }] };
      case 'restore-db-instance-from-db-snapshot': {
        const data = JSON.parse(args[1]);
        assert.equal(data.PubliclyAccessible, false);
        assert.equal(data.BackupRetentionPeriod, 1);
        candidate = { ...active, DBInstanceIdentifier: data.DBInstanceIdentifier, Endpoint: { Address: endpoint(data.DBInstanceIdentifier) },
          DBInstanceStatus: 'available', DeletionProtection: true, BackupRetentionPeriod: 1, TagList: data.Tags };
        return {};
      }
      case 'describe-environments': return { Environments: [{ Status: 'Ready', VersionLabel: 'with-maintenance' }] };
      case 'describe-environment-resources': return { EnvironmentResources: { Instances: [{ Id: 'i-test' }] } };
      case 'get-secret-value': return { SecretString: 'synthetic' };
      case 'update-environment': {
        const next = Object.fromEntries(JSON.parse(args.at(-1)).map(option => [option.OptionName, option.Value]));
        options = { ...options, ...next };
        updates.push([options.DB_HOST, options.DATABASE_RECOVERY_MAINTENANCE]);
        if (failReopen && updates.length === 3) throw new Error('Uncertain reopening response.');
        return {};
      }
      default: throw new Error(`Unexpected AWS call: ${service} ${action}`);
    }
  };
  const connect = async (_instance, host, _role, _password, action) => {
    if(unreachable && host===endpoint(source))throw Error('Source unreachable');
    return action({query:async sql=>{
      if(sql.includes('FROM pg_tables'))return {rows:[{tablename:'staff_users'}]};
      if(sql.includes('SELECT name FROM public.knex_migrations'))return {rows:[{name:'same migration'}]};
      if(sql.includes('AS digest'))return {rows:[{digest:differs&&host!==endpoint(source)?'old':'same'}]};
      return {rows:[]};
    }});
  };
  const readiness = async () => options.DATABASE_RECOVERY_MAINTENANCE === 'true' ? 'maintenance' : 'ready';
  return { env, input, options, updates, operations, sourceHost: endpoint(source), nextHost: endpoint(input.target),
    ops: { aws, connect, readiness, sleep: async () => {}, log: () => {} } };
}

test('live recovery validates the recovered copy and switches only while traffic is frozen', async () => {
  const f = fixture();
  await recoverLive(f.env, f.ops);
  assert.deepEqual(f.updates, [[f.sourceHost, 'true'], [f.nextHost, 'true'], [f.nextHost, 'false']]);
  assert(f.operations.indexOf('restore-db-instance-from-db-snapshot') < f.operations.indexOf('update-environment'));
  assert(!f.operations.includes('delete-db-instance'));
});

test('incompatible protected records reopen the original; uncertain reopen does not roll back new writes', async () => {
  const f = fixture({ differs: true });
  await assert.rejects(recoverLive(f.env, f.ops), /original database was reconnected/);
  assert.deepEqual(f.updates, [[f.sourceHost, 'true'], [f.sourceHost, 'false']]);
  const uncertain = fixture({ failReopen: true });
  await assert.rejects(recoverLive(uncertain.env, uncertain.ops), /could not confirm a safe final state/);
  assert.equal(uncertain.updates.length, 3);
  assert.deepEqual(uncertain.updates.at(-1), [uncertain.nextHost, 'false']);
});

test('an altered recovery request is rejected before AWS calls', async () => {
  const f = fixture();
  f.env.RECOVERY_SOURCE_HOST = 'other.example.com';
  await assert.rejects(recoverLive(f.env, f.ops), /Invalid source endpoint/);
  assert.equal(f.operations.length, 0);
});

test('an unreachable source retains the recovered copy and never switches to it',async()=>{
 const f=fixture({unreachable:true});await assert.rejects(recoverLive(f.env,f.ops),/original database was reconnected/);
 assert.deepEqual(f.updates,[[f.sourceHost,'true'],[f.sourceHost,'false']]);assert(!f.operations.includes('delete-db-instance'));
});
