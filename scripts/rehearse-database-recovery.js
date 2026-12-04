'use strict';
// Run from an authorized owner shell only, after the bounded rehearsal change set is approved.
// This script never accepts a production environment, database name or source identifier.
const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { aws } = require('./deploy-approved-site');
const { recoverLive, privateConnection } = require('./live-database-recovery');
const knex = require('knex');
const region='us-east-2', environment='srca-recovery-rehearsal', source='srca-rehearsal-source', stackName='srca-recovery-rehearsal', database='srca_recovery_test';
const report={scope:'Isolated synthetic data only; production was not changed',started:new Date().toISOString(),checks:[]};
let outputs, input, target, sourceHost, instance, owner, runtime, authorized=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const deadline=Date.now()+150*60000;
function event(check,detail={}){report.checks.push({check,time:new Date().toISOString(),...detail});console.log(check);}
async function wait(action,predicate,max=90){for(let n=0;n<max;n++){assert(Date.now()<deadline,'Rehearsal deadline reached; stop and clean up.');const result=await action();if(predicate(result))return result;await sleep(10000);}throw Error('Rehearsal resource did not become ready.');}
async function describe(){return (await aws('elasticbeanstalk','describe-environments','--environment-names',environment)).Environments[0];}
async function settings(){const result=await aws('elasticbeanstalk','describe-configuration-settings','--application-name','srca-intex','--environment-name',environment);return Object.fromEntries(result.ConfigurationSettings.find(x=>x.DeploymentStatus==='deployed').OptionSettings.filter(x=>x.Namespace==='aws:elasticbeanstalk:application:environment').map(x=>[x.OptionName,x.Value]));}
const connect=(host,action,user='srca_owner',password=owner)=>privateConnection(instance,host,user,password,action,aws,database);
async function health(){const site=await describe();const r=await fetch('http://'+site.CNAME+'/readyz',{signal:AbortSignal.timeout(5000)});return r.ok?(await r.json()).status:null;}
async function cleanup(){
  if(!authorized)return;
  event('CLEANUP_STARTED');
  if(sourceHost&&outputs?.DatabaseGroupId){await aws('rds','modify-db-instance','--db-instance-identifier',source,'--vpc-security-group-ids',outputs.DatabaseGroupId,'--apply-immediately').catch(()=>{});}
  if(target){
    await aws('rds','modify-db-instance','--db-instance-identifier',target,'--no-deletion-protection','--apply-immediately').catch(()=>{});
    for(let n=0;n<60;n++){
      try{await aws('rds','delete-db-instance','--db-instance-identifier',target,'--skip-final-snapshot','--delete-automated-backups');break;}
      catch(error){if(/DBInstanceNotFound/.test(error.message))break;if(n===59)throw Error('Temporary replacement cleanup needs owner attention.');await sleep(10000);}
    }
  }
  const role=(await aws('cloudformation','describe-stack-resource','--stack-name',stackName,'--logical-resource-id','WebRole')).StackResourceDetail.PhysicalResourceId;
  await aws('iam','delete-role-policy','--role-name',role,'--policy-name','OwnRehearsalEnvironmentFiles').catch(()=>{});
  await aws('cloudformation','delete-stack','--stack-name',stackName);
  for(let n=0;n<120;n++){
    let state;
    try{state=(await aws('cloudformation','describe-stacks','--stack-name',stackName)).Stacks[0].StackStatus;}
    catch(error){if(/ValidationError/.test(error.message)){state='DELETE_COMPLETE';}else throw error;}
    if(state==='DELETE_COMPLETE')break;
    if(state==='DELETE_FAILED')throw Error('Temporary rehearsal stack deletion needs owner attention.');
    if(n===119)throw Error('Temporary rehearsal cleanup timed out.');
    await sleep(10000);
  }
  const remaining=(await aws('rds','describe-db-instances')).DBInstances.filter(x=>x.DBInstanceIdentifier===source||x.DBInstanceIdentifier===target);
  assert.equal(remaining.length,0,'Temporary databases must be removed.');
  assert(!await describe(),'Temporary website must be removed.');
  const snapshot=input&&'srca-pre-rehearsal-'+input.request;
  if(snapshot)await aws('rds','delete-db-snapshot','--db-snapshot-identifier',snapshot).catch(()=>{});
  event('CLEANUP_VERIFIED_NO_TEMPORARY_COMPUTE');
}
async function main(){
  assert(process.env.RUN_SRCA_REHEARSAL==='approved','Explicit bounded rehearsal authorization is required.');
  const stack=(await aws('cloudformation','describe-stacks','--stack-name',stackName)).Stacks[0];
  const tags=Object.fromEntries((stack.Tags||[]).map(x=>[x.Key,x.Value]));
  assert(tags.Project==='srca-intex'&&tags.Purpose==='RecoveryRehearsal'&&Date.parse(tags.ExpiresAt)>Date.now()&&Date.parse(tags.ExpiresAt)<=Date.now()+3*3600000,'Invalid rehearsal boundary.');
  authorized=true;
  // Discover resources while the new website is starting; its database is intentionally empty initially.
  outputs=Object.fromEntries((stack.Outputs||[]).map(x=>[x.OutputKey,x.OutputValue]));
  const sourceDb=await wait(async()=>{try{return (await aws('rds','describe-db-instances','--db-instance-identifier',source)).DBInstances[0];}catch{return null;}},x=>x?.DBInstanceStatus==='available');
  sourceHost=sourceDb.Endpoint.Address;
  const resources=await wait(async()=>{try{return (await aws('elasticbeanstalk','describe-environment-resources','--environment-name',environment)).EnvironmentResources;}catch{return null;}},x=>x?.Instances?.length===1);
  instance=resources.Instances[0].Id;
  await aws('ec2','modify-instance-credit-specification','--instance-credit-specifications',JSON.stringify([{InstanceId:instance,CpuCredits:'standard'}]));
  const roleName=(await aws('cloudformation','describe-stack-resource','--stack-name',stackName,'--logical-resource-id','WebRole')).StackResourceDetail.PhysicalResourceId;
  const siteIdentity=await describe();
  assert(siteIdentity.EnvironmentName===environment&&/^e-[a-z0-9]+$/.test(siteIdentity.EnvironmentId),'Unexpected rehearsal environment identity');
  await aws('iam','put-role-policy','--role-name',roleName,'--policy-name','OwnRehearsalEnvironmentFiles','--policy-document',JSON.stringify({Version:'2012-10-17',Statement:[{Effect:'Allow',Action:['s3:GetObject','s3:GetObjectVersion'],Resource:'arn:aws:s3:::elasticbeanstalk-us-east-2-024505387065/resources/environments/'+siteIdentity.EnvironmentId+'/*'}]}));
  await wait(async()=> (await aws('ssm','describe-instance-information','--filters',JSON.stringify([{Key:'InstanceIds',Values:[instance]}]))).InstanceInformationList[0],x=>x?.PingStatus==='Online');
  // Outputs aren't returned until CREATE_COMPLETE. Read only the exact secret/group resources in this stack.
  const logical=async name=>(await aws('cloudformation','describe-stack-resource','--stack-name',stackName,'--logical-resource-id',name)).StackResourceDetail.PhysicalResourceId;
  outputs={...outputs,OwnerPasswordArn:await logical('OwnerPassword'),RuntimePasswordArn:await logical('RuntimePassword'),DatabaseGroupId:await logical('DatabaseGroup'),BlockedDatabaseGroupId:await logical('BlockedDatabaseGroup')};
  owner=(await aws('secretsmanager','get-secret-value','--secret-id',outputs.OwnerPasswordArn)).SecretString;
  runtime=(await aws('secretsmanager','get-secret-value','--secret-id',outputs.RuntimePasswordArn)).SecretString;
  await connect(sourceHost,async client=>{
    assert(/^[A-Za-z0-9]{32}$/.test(runtime),'Unexpected synthetic credential format');
    await client.query("CREATE ROLE srca_app LOGIN PASSWORD '"+runtime+"'");
    // Migrations use the same private TLS tunnel and only the dedicated _test database.
    const migration=knex({client:'pg',connection:client.connectionParameters});
    try{await migration.migrate.latest({directory:path.join(__dirname,'../db/migrations')});}finally{await migration.destroy();}
    await client.query('GRANT CONNECT ON DATABASE srca_recovery_test TO srca_app; GRANT USAGE ON SCHEMA public TO srca_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO srca_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO srca_app;');
    await client.query("INSERT INTO staff_users(id,email,display_name,role,password_hash,active) VALUES($1,'rehearsal-admin@example.test','Synthetic rehearsal admin','admin','!no-human-login',false)",[crypto.randomUUID()]);
  });
  await aws('elasticbeanstalk','restart-app-server','--environment-name',environment);
  await wait(describe,x=>x?.Status==='Ready'&&x.Health==='Green');
  assert.equal(await health(),'ready');
  const deployed=await settings();assert.equal(deployed.DB_HOST,sourceHost);assert.equal(deployed.DB_NAME,database);
  event('SYNTHETIC_SOURCE_AND_WEBSITE_READY');
  const request=crypto.randomUUID(),snapshot='srca-pre-rehearsal-'+request;
  await aws('rds','create-db-snapshot','--db-instance-identifier',source,'--db-snapshot-identifier',snapshot,'--tags','Key=Project,Value=srca-intex','Key=Purpose,Value=RecoveryRehearsal');
  const backup=(await wait(async()=> (await aws('rds','describe-db-snapshots','--db-snapshot-identifier',snapshot)).DBSnapshots[0],x=>x?.Status==='available')).SnapshotCreateTime;
  input={request};target='srca-rehearsal-live-'+request.replaceAll('-','').slice(0,24);
  const vars={RECOVERY_REHEARSAL:'true',RECOVERY_REQUEST_ID:request,RECOVERY_SOURCE_HOST:sourceHost,RECOVERY_MODE:'snapshot',RECOVERY_POINT:snapshot,RECOVERY_TIME:new Date(backup).toISOString().replace(/\.\d{3}Z$/,'Z')};
  await recoverLive({ ...vars, RECOVERY_PHASE: 'prepare' });
  const { DBInstances: [verified] } = await aws('rds','describe-db-instances','--db-instance-identifier',target);
  assert.equal((await settings()).DB_HOST,sourceHost);
  assert.equal(await health(),'ready');
  await connect(verified.Endpoint.Address,async client => {
    await client.query('BEGIN READ ONLY');
    try {
      await client.query('SELECT (SELECT COUNT(*) FROM contacts), (SELECT COUNT(*) FROM inquiries), (SELECT COUNT(*) FROM field_entries)');
    } finally { await client.query('ROLLBACK'); }
  },'srca_app',runtime);
  const promote={ ...vars, RECOVERY_PHASE: 'promote', RECOVERY_RESOURCE_ID: verified.DbiResourceId };
  await assert.rejects(recoverLive({ ...promote, RECOVERY_RESOURCE_ID: 'db-INVALIDREHEARSAL' }), /verified recovery instance is missing, changed, or unavailable/);
  assert.equal((await settings()).DB_HOST,sourceHost);
  event('PRIVATE_COPY_VERIFIED_AND_WRONG_RESOURCE_REFUSED');
  // Protected-state mismatch: a real synthetic staff change made after the real snapshot.
  await connect(sourceHost,c=>c.query("UPDATE staff_users SET display_name='Changed after snapshot'"));
  await assert.rejects(recoverLive(promote),/original database was reconnected/);
  assert.equal((await settings()).DB_HOST,sourceHost);event('PROTECTED_STATE_MISMATCH_PREVENTED_SWITCH');
  await connect(sourceHost,c=>c.query("UPDATE staff_users SET display_name='Synthetic rehearsal admin'"));
  // A second click with the same request resumes the same candidate, never creates a third instance.
  const before=(await aws('rds','describe-db-instances')).DBInstances.filter(x=>x.DBInstanceIdentifier.startsWith('srca-rehearsal-live-')).length;
  await aws('rds','modify-db-instance','--db-instance-identifier',source,'--vpc-security-group-ids',outputs.BlockedDatabaseGroupId,'--apply-immediately');
  await wait(async()=> (await aws('rds','describe-db-instances','--db-instance-identifier',source)).DBInstances[0],x=>x?.VpcSecurityGroups?.[0]?.VpcSecurityGroupId===outputs.BlockedDatabaseGroupId&&x.VpcSecurityGroups[0].Status==='active');
  await assert.rejects(recoverLive(promote));
  assert.equal((await settings()).DB_HOST,sourceHost);event('UNREACHABLE_SOURCE_PREVENTED_SWITCH');
  await aws('rds','modify-db-instance','--db-instance-identifier',source,'--vpc-security-group-ids',outputs.DatabaseGroupId,'--apply-immediately');
  await wait(async()=> (await aws('rds','describe-db-instances','--db-instance-identifier',source)).DBInstances[0],x=>x?.VpcSecurityGroups?.[0]?.VpcSecurityGroupId===outputs.DatabaseGroupId&&x.VpcSecurityGroups[0].Status==='active');
  await wait(health,x=>x==='ready');
  let reopening=false;
  await assert.rejects(recoverLive(promote,{aws:async(service,action,...args)=>{
    const result=await aws(service,action,...args);
    if(action==='update-environment'){
      const options=JSON.parse(args.at(-1));
      if(options.some(x=>x.OptionName==='DB_HOST'&&x.Value.startsWith(target+'.'))&&options.some(x=>x.OptionName==='DATABASE_RECOVERY_MAINTENANCE'&&x.Value==='false')){reopening=true;throw Error('Injected response loss after AWS accepted reopen');}
    }
    return result;
  }}),/could not confirm a safe final state/);
  assert(reopening);await wait(describe,x=>x?.Status==='Ready');await wait(health,x=>x==='ready');
  const final=await settings();assert.equal(final.DB_HOST,verified.Endpoint.Address);assert.equal(final.DATABASE_RECOVERY_MAINTENANCE,'false');
  await connect(final.DB_HOST,c=>c.query("INSERT INTO contacts(id,email,display_name,country,type,is_demo,auto_email_enabled,auto_sms_enabled) VALUES($1,'after-reopen@example.test','Synthetic accepted write','US','donor',true,false,false)",[crypto.randomUUID()]),'srca_app',runtime);
  const after=(await aws('rds','describe-db-instances')).DBInstances.filter(x=>x.DBInstanceIdentifier.startsWith('srca-rehearsal-live-')).length;
  assert.equal(after,before);event('DUPLICATE_REQUEST_REUSED_ONE_REPLACEMENT');
  event('REAL_WEBSITE_SWITCH_HEALTH_AND_NEW_WRITE_VERIFIED');
  event('UNCERTAIN_REOPEN_RETAINED_REPLACEMENT_WITHOUT_AUTOMATIC_ROLLBACK');
}
if(require.main===module)main().then(()=>{report.passed=true;}).catch(()=>{report.passed=false;event('REHEARSAL_FAILED_PRODUCTION_REMAINS_DISABLED');process.exitCode=1;}).finally(async()=>{
  try{await cleanup();report.cleaned=true;}catch{report.cleaned=false;event('CLEANUP_NEEDS_OWNER_ATTENTION');process.exitCode=1;}
  owner=null;runtime=null;report.finished=new Date().toISOString();
  await fs.mkdir(path.join(__dirname,'../artifacts'),{recursive:true});await fs.writeFile(path.join(__dirname,'../artifacts/recovery-rehearsal.json'),JSON.stringify(report,null,2));
});
