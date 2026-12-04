const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../infra/emergency-recovery-handler');
test('generated Lambda artifact exports the configured entry point', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const template = fs.readFileSync(path.join(__dirname, '../infra/emergency-recovery.yaml'), 'utf8');
  const source = template.split('        ZipFile: |\n')[1].split('\n  PortalUrl:')[0]
    .split('\n').map(line => line.startsWith('          ') ? line.slice(10) : line).join('\n');
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, require, Buffer });
  assert.equal(typeof module.exports.handler, 'function');
});
const id = '12345678-1234-4123-8123-123456789abc';
function fixture() {
  const records = new Map([['ADMIN#'+id,{sub:'test-sub',active:true,epoch:'current',authVersion:1}]]);
  let signedOut=false, enabled=true, dispatches=0, mfa=true;
  const token=claims=>['header',Buffer.from(JSON.stringify({iss:'https://cognito-idp.us-east-2.amazonaws.com/pool',client_id:'client',sub:'test-sub',token_use:'access',auth_time:Math.floor(Date.now()/1000),...claims})).toString('base64url'),'signature'].join('.');
  const store={get:async key=>records.get(key),put:async(key,data,expected)=>{const previous=records.get(key);if(expected===true&&previous||expected&&expected!==true&&Object.entries(expected).some(([k,v])=>previous?.[k]!==v))throw Object.assign(Error('Request changed'),{status:409});records.set(key,data);},remove:async(key,expected)=>{const previous=records.get(key);assert(Object.entries(expected||{}).every(([k,v])=>previous?.[k]===v));records.delete(key);},increment:async()=>1};
  const handler=createHandler({env:{region:'us-east-2',pool:'pool',client:'client',enabled:true},store,page:'Independent recovery',
    configuration:async()=>({DB_HOST:'srca-original.test.us-east-2.rds.amazonaws.com',DATABASE_RECOVERY_LIVE_ENABLED:'true'}),
    invoke:async()=>({ok:true,snapshots:[{id:'srca-pre-demo',createdAt:'2026-12-03T04:22:00Z',ready:true}],latest:'2026-12-03T05:22:00Z'}),
    github:async(method)=>{if(method==='POST'){dispatches++;return null;}return {workflow_runs:[]};},
    cognito:async(operation)=>{
      if(operation==='GetUser'){if(signedOut)throw Error('Revoked');return {Username:id,UserMFASettingList:mfa?['SOFTWARE_TOKEN_MFA']:[]};}
      if(operation==='AdminGetUser')return {Enabled:enabled,UserMFASettingList:['SOFTWARE_TOKEN_MFA'],UserAttributes:[{Name:'sub',Value:'test-sub'}]};
      if(operation==='AdminDisableUser'){enabled=false;return {};}
      if(operation==='AdminUserGlobalSignOut'){signedOut=true;return {};}
      if(operation==='AdminDeleteUser')return {};
      throw Error('Unexpected identity call '+operation);
    }});
  const request=(route,body={},claims={})=>handler({rawPath:route,headers:{origin:'https://portal.lambda-url.us-east-2.on.aws',authorization:'Bearer '+token(claims),'content-type':'application/json'},body:JSON.stringify(body),requestContext:{domainName:'portal.lambda-url.us-east-2.on.aws',http:{method:'POST',sourceIp:'test'}}});
  return {handler,request,records,dispatches:()=>dispatches,withoutMfa:()=>{mfa=false;}};
}
test('independent sign-in requires fresh MFA in the expected identity pool and honors revocation without PostgreSQL',async()=>{
  const f=fixture();assert.equal((await f.request('/api/status')).statusCode,200);
  assert.equal((await f.request('/api/status',{}, {iss:'https://other-pool'})).statusCode,401);
  assert.equal((await f.request('/api/status',{}, {auth_time:1})).statusCode,401);
  assert.deepEqual(await f.handler({action:'revoke',staffId:id}),{ok:true});
  assert.notEqual((await f.request('/api/status')).statusCode,200);
  assert.equal(f.records.get('ADMIN#'+id).active,false);
  assert.deepEqual(await f.handler({action:'purge',staffId:id}),{ok:true});assert.equal(f.records.has('ADMIN#'+id),false);
  const missing=fixture();missing.withoutMfa();assert.equal((await missing.request('/api/status')).statusCode,403);
});
test('restore confirms the selected time and prevents duplicate dispatch even when workflow progress is uncertain',async()=>{
  const f=fixture();const response=await f.request('/api/prepare',{snapshot:'srca-pre-demo'});assert.equal(response.statusCode,200);const confirmation=JSON.parse(response.body);
  assert.equal((await f.request('/api/start',{request:confirmation.request,confirmedTime:confirmation.time,acknowledge:false})).statusCode,400);
  assert.equal((await f.request('/api/start',{request:confirmation.request,confirmedTime:'changed',acknowledge:true})).statusCode,409);
  const input={request:confirmation.request,confirmedTime:confirmation.time,acknowledge:true};
  assert.equal((await f.request('/api/start',input)).statusCode,200);
  assert.equal((await f.request('/api/start',input)).statusCode,409);assert.equal(f.dispatches(),1);
  assert.match((await f.request('/api/progress')).body,/uncertain/);
});
test('the independent static page loads without database or identity calls and rejects foreign-origin commands',async()=>{
  const f=fixture();const page=await f.handler({rawPath:'/',headers:{},requestContext:{http:{method:'GET'}}});assert.equal(page.statusCode,200);assert.equal(page.body,'Independent recovery');
  const denied=await f.handler({rawPath:'/api/start',headers:{origin:'https://other.example','content-type':'application/json'},body:'{}',requestContext:{domainName:'portal.lambda-url.us-east-2.on.aws',http:{method:'POST'}}});assert.equal(denied.statusCode,403);assert.equal(f.dispatches(),0);
});

test('website and independent entry points share one atomic request lock',async()=>{
 const f=fixture();const base={action:'website-start',staffId:id,mode:'snapshot',point:'srca-pre-demo',time:'2026-12-03T04:22:00Z',host:'srca-original.test.us-east-2.rds.amazonaws.com'};
 const results=await Promise.all([f.handler({...base,request:'12345678-1234-4123-8123-123456789abc'}),f.handler({...base,request:'12345678-1234-4123-8123-123456789abd'})]);
 assert.equal(results.filter(r=>r.ok).length,1);assert.equal(results.find(r=>!r.ok).status,409);assert.equal(f.dispatches(),1);
 assert.match((await f.handler({action:'website-status',staffId:id})).progress.status,/uncertain/);
 const publicCall=await f.handler({rawPath:'/api/website-start',headers:{origin:'https://portal.lambda-url.us-east-2.on.aws','content-type':'application/json'},body:JSON.stringify(base),requestContext:{domainName:'portal.lambda-url.us-east-2.on.aws',http:{method:'POST'}}});
 assert.equal(publicCall.statusCode,401);assert.equal(f.dispatches(),1);
});
