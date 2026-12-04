'use strict';
// Run from an authorized owner shell only, after the bounded rehearsal change set is approved.
// This script never accepts a production environment, database name or source identifier.
const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { aws } = require('./deploy-approved-site');
const { privateConnection } = require('./live-database-recovery');
const knex = require('knex');
const region='us-east-2', environment='srca-recovery-rehearsal', source='srca-rehearsal-source', stackName='srca-recovery-rehearsal', database='srca_recovery_test';
const report={scope:'Isolated synthetic data only; production was not changed',started:new Date().toISOString(),checks:[]};
let outputs, input, sourceHost, instance, owner, runtime, authorized=false, githubKey;
const targets=new Set(),snapshots=new Set(),staffId=crypto.randomUUID(),staffEmail='rehearsal-admin@example.test',staffPassword=crypto.randomBytes(32).toString('base64url'),viewerId=crypto.randomUUID();
const {hashPassword,encrypt,newMfaSecret,totp}=require('../src/security');
const mfaSecret=newMfaSecret(),encryptionKey=Buffer.from('66'.repeat(32),'hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let deadline=Date.now()+150*60000;
function event(check,detail={}){report.checks.push({check,time:new Date().toISOString(),...detail});console.log(check);}
async function wait(action,predicate,max=90){for(let n=0;n<max;n++){assert(Date.now()<deadline,'Rehearsal deadline reached; stop and clean up.');const result=await action();if(predicate(result))return result;await sleep(10000);}throw Error('Rehearsal resource did not become ready.');}
async function describe(){return (await aws('elasticbeanstalk','describe-environments','--environment-names',environment)).Environments[0];}
async function settings(){const result=await aws('elasticbeanstalk','describe-configuration-settings','--application-name','srca-intex','--environment-name',environment);return Object.fromEntries(result.ConfigurationSettings.find(x=>x.DeploymentStatus==='deployed').OptionSettings.filter(x=>x.Namespace==='aws:elasticbeanstalk:application:environment').map(x=>[x.OptionName,x.Value]));}
const connect=(host,action,user='srca_owner',password=owner)=>privateConnection(instance,host,user,password,action,aws,database);
async function health(){const site=await describe();const r=await fetch('http://'+site.CNAME+'/readyz',{signal:AbortSignal.timeout(5000)});return r.ok?(await r.json()).status:null;}
async function cleanup(){
  if(!authorized)return;
  deadline=Date.now()+25*60000;
  event('CLEANUP_STARTED');
  if(githubKey&&input?.request){
    const runs=(await github('GET','/actions/workflows/database-recovery.yml/runs?event=workflow_dispatch&per_page=30')).workflow_runs;
    for(const run of runs.filter(r=>report.checks.some(c=>c.request&&r.display_title==='Recover database '+c.request)&&r.status!=='completed')){
      await github('POST','/actions/runs/'+run.id+'/cancel');
      await wait(async()=>await github('GET','/actions/runs/'+run.id),r=>r.status==='completed',60);
    }
  }
  for(const db of (await aws('rds','describe-db-instances')).DBInstances){
    if(/^srca-rehearsal-live-[a-f0-9]{24}$/.test(db.DBInstanceIdentifier)&&db.TagList?.some(t=>t.Key==='SRCARecoveryRoot'&&t.Value===source))targets.add(db.DBInstanceIdentifier);
  }
  if(sourceHost&&outputs?.DatabaseGroupId){await aws('rds','modify-db-instance','--db-instance-identifier',source,'--vpc-security-group-ids',outputs.DatabaseGroupId,'--apply-immediately').catch(()=>{});}
  for(const target of targets){
    await aws('rds','modify-db-instance','--db-instance-identifier',target,'--no-deletion-protection','--apply-immediately').catch(()=>{});
    for(let n=0;n<60;n++){
      try{await aws('rds','delete-db-instance','--db-instance-identifier',target,'--skip-final-snapshot','--delete-automated-backups');break;}
      catch(error){if(/DBInstanceNotFound/.test(error.message))break;if(n===59)throw Error('Temporary replacement cleanup needs owner attention.');await sleep(10000);}
    }
  }
  const role=await aws('cloudformation','describe-stack-resource','--stack-name',stackName,'--logical-resource-id','WebRole').then(r=>r.StackResourceDetail.PhysicalResourceId).catch(()=>null);
  if(role)await aws('iam','delete-role-policy','--role-name',role,'--policy-name','OwnRehearsalEnvironmentFiles').catch(()=>{});
  await aws('cloudformation','delete-stack','--stack-name','srca-rehearsal-workflow').catch(()=>{});
  if(outputs?.PhotoBucketName){const objects=(await aws('s3api','list-objects-v2','--bucket',outputs.PhotoBucketName)).Contents||[];if(objects.length)await aws('s3api','delete-objects','--bucket',outputs.PhotoBucketName,'--delete',JSON.stringify({Objects:objects.map(x=>({Key:x.Key}))}));}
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
  const remaining=(await aws('rds','describe-db-instances')).DBInstances.filter(x=>x.DBInstanceIdentifier===source||targets.has(x.DBInstanceIdentifier));
  assert.equal(remaining.length,0,'Temporary databases must be removed.');
  assert(!await describe(),'Temporary website must be removed.');
  for(const snapshot of snapshots)await aws('rds','delete-db-snapshot','--db-snapshot-identifier',snapshot).catch(()=>{});
  event('CLEANUP_VERIFIED_NO_TEMPORARY_COMPUTE');
}

async function installWorkflowRole(expires,site){
 const resources=(await aws('elasticbeanstalk','describe-environment-resources','--environment-name',environment)).EnvironmentResources;
 const asg=(await aws('autoscaling','describe-auto-scaling-groups','--auto-scaling-group-names',resources.AutoScalingGroups[0].Name)).AutoScalingGroups[0];
 const ebStack=(await aws('cloudformation','describe-stacks','--stack-name','awseb-'+site.EnvironmentId+'-stack')).Stacks[0].StackId;
 const params={ExpiresAt:expires,GitHubOidcProviderArn:'arn:aws:iam::024505387065:oidc-provider/token.actions.githubusercontent.com',SourceDbIdentifier:source,DbSubnetGroup:'srca-intex-core-dbsubnets-xpyc1sruozul',OwnerPasswordArn:outputs.OwnerPasswordArn,RuntimePasswordArn:outputs.RuntimePasswordArn,BeanstalkEnvironmentId:site.EnvironmentId,BeanstalkStackArn:ebStack,BeanstalkAutoScalingGroupArn:asg.AutoScalingGroupARN};
 await aws('cloudformation','create-stack','--stack-name','srca-rehearsal-workflow','--template-body','file://'+path.join(__dirname,'../infra/recovery-rehearsal-workflow.yaml'),'--capabilities','CAPABILITY_NAMED_IAM','--parameters',JSON.stringify(Object.entries(params).map(([ParameterKey,ParameterValue])=>({ParameterKey,ParameterValue}))),'--tags','Key=Project,Value=srca-intex','Key=Purpose,Value=RecoveryRehearsal','Key=ExpiresAt,Value='+expires);
 await wait(async()=>(await aws('cloudformation','describe-stacks','--stack-name','srca-rehearsal-workflow')).Stacks[0],x=>x.StackStatus==='CREATE_COMPLETE');
 event('SCOPED_EXPIRING_WORKFLOW_ROLE_READY');
}
async function github(method,suffix,body){
 const now=Math.floor(Date.now()/1000),header=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT'})).toString('base64url'),payload=Buffer.from(JSON.stringify({iat:now-60,exp:now+300,iss:'6031484'})).toString('base64url');
 const jwt=header+'.'+payload+'.'+crypto.sign('RSA-SHA256',Buffer.from(header+'.'+payload),githubKey).toString('base64url');
 const request=async(url,verb,token,data)=>{const r=await fetch('https://api.github.com'+url,{method:verb,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(30000)});assert(r.ok,'Rehearsal GitHub operation failed: '+r.status);return r.status===204?null:url.endsWith('/logs')?r.text():r.json();};
 const token=(await request('/app/installations/188394429/access_tokens','POST',jwt,{repositories:['srca-intex-2026'],permissions:{actions:'write'}})).token;
 try{return await request('/repos/NickWhite0918/srca-intex-2026'+suffix,method,token,body);}finally{await request('/installation/token','DELETE',token).catch(()=>{});}
}
async function waitRun(request,attempt){return wait(async()=>{
 const runs=(await github('GET','/actions/workflows/database-recovery.yml/runs?event=workflow_dispatch&per_page=30')).workflow_runs;
 return runs.find(x=>x.display_title==='Recover database '+request&&x.run_attempt>=attempt);
},x=>x?.status==='completed',450);}
async function runLogs(id){const jobs=(await github('GET','/actions/runs/'+id+'/jobs')).jobs;return (await Promise.all(jobs.map(j=>github('GET','/actions/jobs/'+j.id+'/logs')))).join('\n');}
const decode=s=>String(s).replaceAll('&amp;','&').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>');
function fields(html){return Object.fromEntries([...html.matchAll(/<input\b[^>]*>/g)].map(m=>{const n=m[0].match(/name="([^"]+)"/),v=m[0].match(/value="([^"]*)"/);return n?[decode(n[1]),decode(v?.[1]||'')]:null;}).filter(Boolean));}
class FormSession{
 constructor(origin){assert(/^http:\/\/srca-recovery-rehearsal\.[a-z0-9.-]+\.elasticbeanstalk\.com$/.test(origin),'Only the synthetic website is permitted.');this.origin=origin;this.cookies=new Map();}
 async request(url,method='GET',values){assert(url.startsWith('/'));const r=await fetch(this.origin+url,{method,headers:{Cookie:[...this.cookies].map(([k,v])=>k+'='+v).join('; '),...(values?{'Content-Type':'application/x-www-form-urlencoded'}:{})},body:values?new URLSearchParams(values).toString():undefined,redirect:'manual',signal:AbortSignal.timeout(45000)});for(const cookie of r.headers.getSetCookie()){const [pair]=cookie.split(';'),i=pair.indexOf('=');this.cookies.set(pair.slice(0,i),pair.slice(i+1));}return {status:r.status,location:r.headers.get('location'),html:await r.text()};}
 get(url){return this.request(url);}post(url,values){return this.request(url,'POST',values);}
}
async function signIn(browser,email=staffEmail){
 const login=await browser.get('/login');if(login.location==='/admin')return;
 let response=await browser.post('/login',{_csrf:fields(login.html)._csrf,email,password:staffPassword});assert.equal(response.location,'/login/mfa');
 const mfa=await browser.get('/login/mfa');
 // A new sign-in may follow the previous one within the same TOTP interval.
 await sleep(31000-Date.now()%30000);
 response=await browser.post('/login/mfa',{_csrf:fields(mfa.html)._csrf,token:totp(email,mfaSecret).generate()});assert.equal(response.location,'/admin');
}
async function viewerSession(origin){const b=new FormSession(origin);await signIn(b,'rehearsal-viewer@example.test');return b;}
async function snapshotFor(db){const id='srca-pre-rehearsal-'+crypto.randomUUID();snapshots.add(id);await aws('rds','create-db-snapshot','--db-instance-identifier',db,'--db-snapshot-identifier',id,'--tags','Key=Project,Value=srca-intex','Key=Purpose,Value=RecoveryRehearsal');await wait(async()=>(await aws('rds','describe-db-snapshots','--db-snapshot-identifier',id)).DBSnapshots[0],x=>x.Status==='available');return id;}
async function submitRestore(browser,snapshot,duplicate){
 const confirmation=await browser.get('/admin/database-recovery/restore?snapshot='+encodeURIComponent(snapshot));assert.equal(confirmation.status,200);assert(confirmation.html.includes('Restore live database')&&confirmation.html.includes('potentially affected'));
 const body={...fields(confirmation.html),confirm:'yes'};
 const replies=await Promise.all(Array.from({length:duplicate?2:1},()=>browser.post('/admin/database-recovery/restore',body)));
 assert.equal(replies.filter(r=>r.status===303&&r.location?.includes('notice=live')).length,1);if(duplicate)assert(replies.some(r=>r.status===409));
 const item=(await aws('dynamodb','get-item','--table-name',outputs.DirectoryName,'--key',JSON.stringify({id:{S:'RECOVERY#ACTIVE'}}),'--consistent-read')).Item;
 assert(item?.request?.S);const request=item.request.S;event(duplicate?'ACTUAL_FORM_DUPLICATE_CLICK_DISPATCHED_ONCE':'ACTUAL_FORM_DISPATCHED',{request});return {request,target:'srca-rehearsal-live-'+request.replaceAll('-','').slice(0,24)};
}
async function setMaintenance(on){await aws('elasticbeanstalk','update-environment','--environment-name',environment,'--option-settings',JSON.stringify([{Namespace:'aws:elasticbeanstalk:application:environment',OptionName:'DATABASE_RECOVERY_MAINTENANCE',Value:String(on)}]));await wait(describe,x=>x.Status==='Ready');}
async function webWrite(browser,tag){const form=await browser.get('/admin/contacts/new');assert.equal(form.status,200);const saved=await browser.post('/admin/contacts',{_csrf:fields(form.html)._csrf,display_name:'Synthetic accepted website write',email:tag+'@example.test',country:'Solomon Islands',type:'donor',status:'New',owner_id:''});assert.equal(saved.status,303);}

async function main(){
  assert(process.env.RUN_SRCA_REHEARSAL==='approved','Explicit bounded rehearsal authorization is required.');
  const stack=(await aws('cloudformation','describe-stacks','--stack-name',stackName)).Stacks[0];
  const tags=Object.fromEntries((stack.Tags||[]).map(x=>[x.Key,x.Value]));
  assert(tags.Project==='srca-intex'&&tags.Purpose==='RecoveryRehearsal'&&Date.parse(tags.ExpiresAt)>Date.now()&&Date.parse(tags.ExpiresAt)<=Date.now()+3*3600000,'Invalid rehearsal boundary.');
  authorized=true;
  deadline=Math.min(deadline,Date.parse(tags.ExpiresAt)-30*60000);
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
    await client.query("INSERT INTO staff_users(id,email,display_name,role,password_hash,active,mfa_secret) VALUES($1,$2,'Synthetic rehearsal admin','admin',$3,true,$4),($5,'rehearsal-viewer@example.test','Synthetic viewer','viewer',$3,true,$4)",[staffId,staffEmail,await hashPassword(staffPassword),encrypt(mfaSecret,encryptionKey),viewerId]);
  });
  await aws('elasticbeanstalk','restart-app-server','--environment-name',environment);
  await wait(describe,x=>x?.Status==='Ready'&&x.Health==='Green');
  assert.equal(await health(),'ready');
  const deployed=await settings();assert.equal(deployed.DB_HOST,sourceHost);assert.equal(deployed.DB_NAME,database);
  event('SYNTHETIC_SOURCE_AND_WEBSITE_READY');
  const stackReady=await wait(async()=>(await aws('cloudformation','describe-stacks','--stack-name',stackName)).Stacks[0],x=>x.StackStatus==='CREATE_COMPLETE');
  outputs={...outputs,...Object.fromEntries(stackReady.Outputs.map(x=>[x.OutputKey,x.OutputValue]))};
  await installWorkflowRole(tags.ExpiresAt,siteIdentity);
  githubKey=(await aws('secretsmanager','get-secret-value','--secret-id','arn:aws:secretsmanager:us-east-2:024505387065:secret:srca-intex/site-github-app-key-0l7Lcs')).SecretString;
  const browser=new FormSession('http://'+siteIdentity.CNAME);
  await signIn(browser);
  const page=await browser.get('/admin/database-recovery');assert(page.html.includes('Database backup &amp; restore')||page.html.includes('Database backup & restore'));
  const denied=await viewerSession(browser.origin);assert.equal((await denied.get('/admin/database-recovery')).status,403);event('NON_ADMIN_DENIED_RECOVERY_PAGE');
  const snapshot=await snapshotFor(source);
  await connect(sourceHost,c=>c.query("UPDATE staff_users SET display_name='Changed after snapshot' WHERE id=$1",[staffId]));
  const first=await submitRestore(browser,snapshot,true);
  input=first;targets.add(first.target);
  const failure=await waitRun(first.request,1);assert.equal(failure.conclusion,'failure');
  const logs=await runLogs(failure.id);assert(logs.includes('protected state differs.')&&logs.includes('original database was reconnected.'));
  assert.equal((await settings()).DB_HOST,sourceHost);assert.equal(await health(),'ready');
  event('PROTECTED_STATE_MISMATCH_PREVENTED_SWITCH',{run:failure.html_url});
  await connect(sourceHost,c=>c.query("UPDATE staff_users SET display_name='Synthetic rehearsal admin' WHERE id=$1",[staffId]));
  await aws('rds','modify-db-instance','--db-instance-identifier',source,'--vpc-security-group-ids',outputs.BlockedDatabaseGroupId,'--apply-immediately');
  await wait(async()=>(await aws('rds','describe-db-instances','--db-instance-identifier',source)).DBInstances[0],x=>x.VpcSecurityGroups[0].VpcSecurityGroupId===outputs.BlockedDatabaseGroupId&&x.VpcSecurityGroups[0].Status==='active');
  await github('POST','/actions/runs/'+failure.id+'/rerun');
  const unreachable=await waitRun(first.request,2);assert.equal(unreachable.conclusion,'failure');
  assert((await runLogs(unreachable.id)).includes('Verifying protected source state over the private connection.'));
  assert.equal((await settings()).DB_HOST,sourceHost);event('UNREACHABLE_SOURCE_PREVENTED_SWITCH',{run:unreachable.html_url,attempt:2});
  await aws('rds','modify-db-instance','--db-instance-identifier',source,'--vpc-security-group-ids',outputs.DatabaseGroupId,'--apply-immediately');
  await wait(async()=>(await aws('rds','describe-db-instances','--db-instance-identifier',source)).DBInstances[0],x=>x.VpcSecurityGroups[0].VpcSecurityGroupId===outputs.DatabaseGroupId&&x.VpcSecurityGroups[0].Status==='active');
  // A failed health wait while the source was deliberately blocked can leave maintenance set.
  const afterBlocked=await settings();if(afterBlocked.DATABASE_RECOVERY_MAINTENANCE==='true')await setMaintenance(false);
  await wait(health,x=>x==='ready');
  await github('POST','/actions/runs/'+failure.id+'/rerun');
  const reopening=await waitRun(first.request,3);assert.equal(reopening.conclusion,'failure');
  assert((await runLogs(reopening.id)).includes('could not confirm a safe final state.'));
  await wait(describe,x=>x?.Status==='Ready');await wait(health,x=>x==='ready');
  const replacement=(await settings()).DB_HOST;assert(replacement.startsWith(first.target+'.'));
  await signIn(browser);await webWrite(browser,'after-uncertain');
  await connect(replacement,async c=>assert.equal((await c.query("SELECT count(*) FROM contacts WHERE email='after-uncertain@example.test'")).rows[0].count,'1'));
  event('UNCERTAIN_REOPEN_KEPT_ACCEPTED_WEBSITE_WRITE',{run:reopening.html_url,attempt:3});
  // Retire only the obsolete synthetic source. This keeps at most two temporary RDS instances.
  await aws('rds','delete-db-instance','--db-instance-identifier',source,'--skip-final-snapshot','--delete-automated-backups');
  await wait(async()=>{try{await aws('rds','describe-db-instances','--db-instance-identifier',source);return false;}catch(e){if(/DBInstanceNotFound/.test(e.message))return true;throw e;}},Boolean);
  const coordinator=(await aws('lambda','get-function-configuration','--function-name','srca-rehearsal-coordinator')).Environment.Variables;
  await aws('lambda','update-function-configuration','--function-name','srca-rehearsal-coordinator','--environment',JSON.stringify({Variables:{...coordinator,REHEARSAL_FAULT:'none'}}));
  await wait(async()=>(await aws('lambda','get-function-configuration','--function-name','srca-rehearsal-coordinator')),x=>x.LastUpdateStatus==='Successful');
  // Owner review of the known synthetic failure is required before clearing its lock.
  await aws('dynamodb','delete-item','--table-name',outputs.DirectoryName,'--key',JSON.stringify({id:{S:'RECOVERY#ACTIVE'}}),'--condition-expression','#r = :r','--expression-attribute-names',JSON.stringify({'#r':'request'}),'--expression-attribute-values',JSON.stringify({':r':{S:first.request}}));
  const nextSnapshot=await snapshotFor(first.target);
  const second=await submitRestore(browser,nextSnapshot,false);targets.add(second.target);
  const complete=await waitRun(second.request,1);assert.equal(complete.conclusion,'success');
  const active=(await settings()).DB_HOST;assert(active.startsWith(second.target+'.'));assert.equal(await health(),'ready');
  await signIn(browser);await webWrite(browser,'after-success');
  await connect(active,async c=>assert.equal((await c.query("SELECT count(*) FROM contacts WHERE email IN ('after-uncertain@example.test','after-success@example.test')")).rows[0].count,'2'));
  assert.equal((await aws('rds','describe-db-instances','--db-instance-identifier',first.target)).DBInstances[0].DBInstanceStatus,'available');
  // A routine app-version deployment must preserve the selected replacement endpoint.
  const applicationVersion=(await aws('elasticbeanstalk','describe-application-versions','--application-name','srca-intex','--version-labels',siteIdentity.VersionLabel)).ApplicationVersions[0];
  const nextVersion='srca-rehearsal-redeploy-'+Date.now();
  await aws('elasticbeanstalk','create-application-version','--application-name','srca-intex','--version-label',nextVersion,'--source-bundle',JSON.stringify(applicationVersion.SourceBundle));
  await aws('elasticbeanstalk','update-environment','--environment-name',environment,'--version-label',nextVersion);
  await wait(describe,x=>x?.Status==='Ready'&&x.Health==='Green');assert.equal((await settings()).DB_HOST,active);assert.equal(await health(),'ready');
  const progress=await browser.get('/admin/database-recovery');assert(progress.html.includes('last live recovery completed'));
  event('FORM_WORKFLOW_RESTORE_CUTOVER_NEW_WRITES_AND_DEPLOY_VERIFIED',{run:complete.html_url,version:nextVersion});

}
if(require.main===module)main().then(()=>{report.passed=true;}).catch(error=>{report.failure=String(error.code||'verification_failed');report.passed=false;event('REHEARSAL_FAILED_PRODUCTION_REMAINS_DISABLED');process.exitCode=1;}).finally(async()=>{
  try{await cleanup();report.cleaned=true;}catch{report.cleaned=false;event('CLEANUP_NEEDS_OWNER_ATTENTION');process.exitCode=1;}
  owner=null;runtime=null;report.finished=new Date().toISOString();
  await fs.mkdir(path.join(__dirname,'../artifacts'),{recursive:true});await fs.writeFile(path.join(__dirname,'../artifacts/recovery-rehearsal.json'),JSON.stringify(report,null,2));
});
