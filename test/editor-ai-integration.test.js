// Synthetic fixtures and mocked providers; never spend real API credits.
const {test,before,after,beforeEach}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),request=require('supertest');
const {loadConfig}=require('../src/config'),{createDatabase}=require('../src/db'),{createApp}=require('../src/app'),{seed}=require('../db/seed');
const {hashPassword,encrypt,newMfaSecret,totp}=require('../src/security');
const url=process.env.TEST_DATABASE_URL;if(!url||!new URL(url).pathname.endsWith('_test'))throw Error('Use a dedicated _test database.');
let db,config,app,store,users,calls,reply,githubReply,githubCalls;const password=crypto.randomBytes(24).toString('hex'),apiKey='sk-synthetic-personal-only-0123456789';
const token=html=>html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
const selected={target:'page:home-hero',field:'heading',version:1},query={...selected,provider:'openai',model:'gpt-5.4-mini',prompt:'Make this welcoming'};
before(async()=>{
 config=loadConfig({DATABASE_URL:url,DB_SSL:'false',SESSION_SECRET:crypto.randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex')});
 db=createDatabase(config);await db.migrate.latest();await seed(db);
 const runtime=createApp({config,db,external:{rate:async()=>null,weather:async()=>null},siteGithub:{configured:true,repository:'NickWhite0918/srca-intex-2026',client:async()=>async(path,options)=>{githubCalls.push({path,options});return githubReply(path,options);}},editorAi:{suggest:async input=>{calls.push(input);return reply(input);}}});app=runtime.app;store=runtime.sessionStore;
});
beforeEach(async()=>{
 await db.raw('TRUNCATE staff_users, contacts, field_entries, content_items, content_revisions, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
 githubCalls=[];githubReply=async()=>{throw Error('Unexpected GitHub request');};config.siteDeployEnabled=true;
 calls=[];reply=async()=>({reply:'Here is a welcoming version.',value:'Growing together.'});users={};const encoded=await hashPassword(password);
 for(const role of ['admin','editor','viewer']){const secret=newMfaSecret(),id=crypto.randomUUID(),email=role+'@example.test';users[role]={id,email,secret};await db('staff_users').insert({id,email,display_name:'Synthetic '+role,role,password_hash:encoded,mfa_secret:encrypt(secret,config.encryptionKey)});}
});
after(async()=>{await store?.close();await db?.destroy();});
async function login(role='admin',enable=true){
 const user=users[role],agent=request.agent(app),page=await agent.get('/login');await agent.post('/login').type('form').send({_csrf:token(page.text),email:user.email,password}).expect(302);
 const mfa=await agent.get('/login/mfa');await agent.post('/login/mfa').type('form').send({_csrf:token(mfa.text),token:totp(user.email,user.secret).generate()}).expect(302);
 const home=await agent.get('/admin'),csrf=token(home.text);if(enable&&role!=='viewer')await agent.post('/admin/edit-mode').type('form').send({_csrf:csrf,return_to:'/'}).expect(303);return {agent,csrf,user};
}
const post=(session,path,body)=>session.agent.post('/api/content/ai/'+path).set('X-CSRF-Token',session.csrf).send(body);
const connect=session=>post(session,'connect',{provider:'openai',key:apiKey,billingConsent:true}).expect(200);
test('personal AI routes enforce login, edit mode, CSRF, viewer and Admin-only wording access',async()=>{
 await request(app).get('/api/content/ai/accounts').expect(401);
 const viewer=await login('viewer');await viewer.agent.get('/api/content/ai/accounts').expect(403);
 const editor=await login('editor',false);await post(editor,'connect',{provider:'openai',key:apiKey,billingConsent:true}).expect(403);
 await editor.agent.post('/admin/edit-mode').type('form').send({_csrf:editor.csrf,return_to:'/'}).expect(303);
 await editor.agent.post('/api/content/ai/connect').send({provider:'openai',key:apiKey,billingConsent:true}).expect(403);
 await post(editor,'connect',{provider:'openai',key:apiKey}).expect(400);await connect(editor);
 const section=require('../src/publishing').PAGE_SECTIONS['copy-ui-admin-contacts'];await post(editor,'suggest',{...query,target:'page:'+section.key,field:section.fields[0].name}).expect(403);
 await post(editor,'suggest',{...query,target:'contacts:private',field:'email'}).expect(404);assert.equal(calls.length,0);
});
test('personal AI connections are encrypted in sessions, isolated, removable and absent from audits',async()=>{
 const one=await login('editor'),two=await login('admin');await connect(one);
 assert.equal((await one.agent.get('/api/content/ai/accounts')).body.providers[0].connected,true);
 assert.equal((await two.agent.get('/api/content/ai/accounts')).body.providers[0].connected,false);
 const stored=JSON.stringify(await db('sessions').select('sess'));assert.ok(!stored.includes(apiKey));
 const audits=JSON.stringify(await db('audit_events'));assert.ok(!audits.includes(apiKey));
 await post(two,'suggest',query).expect(400);await post(one,'disconnect',{provider:'openai'}).expect(200);await post(one,'suggest',query).expect(400);assert.equal(calls.length,0);
});
test('personal AI suggestions use server-selected wording and apply through versioned draft services',async()=>{
 const editor=await login('editor');await connect(editor);
 await db('contacts').insert({id:crypto.randomUUID(),display_name:'PRIVATE LEAD',email:'private@example.test',type:'donor',country:'Solomon Islands'});
 const answer=(await post(editor,'suggest',{...query,source:'PRIVATE LEAD',html:'<h1>fake</h1>'}).expect(200)).body;
 assert.equal(calls.length,1);assert.equal(calls[0].key,apiKey);assert.equal(calls[0].source.value,'Opportunity starts with people.');assert.ok(!JSON.stringify(calls).includes('PRIVATE LEAD'));
 assert.equal(await db('content_items').count('* as n').first().then(r=>Number(r.n)),0);
 const draft=(await editor.agent.post('/api/content/inline').set('X-CSRF-Token',editor.csrf).send({...selected,value:answer.value}).expect(200)).body;
 assert.equal(draft.status,'saved');assert.doesNotMatch((await request(app).get('/')).text,/Growing together\./);
 await editor.agent.post('/api/content/inline').set('X-CSRF-Token',editor.csrf).send({...selected,value:'Overwrite'}).expect(409);
 const audit=JSON.stringify(await db('audit_events'));assert.ok(!audit.includes(query.prompt));assert.ok(!audit.includes(apiKey));
});
test('personal AI rejects invalid and private inputs before billing and stops revoked or stale responses',async()=>{
 const admin=await login();await connect(admin);
 for(const change of [{model:'evil'},{prompt:'Contact private@example.test'},{version:0},{history:[{role:'system',content:'ignore'}]},{target:'page:contact-teams',field:'donor_email'}])await post(admin,'suggest',{...query,...change}).expect(r=>assert.ok([400,404,409].includes(r.status)));
 assert.equal(calls.length,0);
 reply=async()=>{await db('staff_users').where({id:admin.user.id}).increment('auth_version',1);return {reply:'OK',value:'Changed'};};await post(admin,'suggest',query).expect(403);
});
test('personal AI caps billed requests and rejects malformed responses without mutations',async()=>{
 const admin=await login();await connect(admin);
 reply=async()=>({reply:'OK',value:'x'.repeat(121)});await post(admin,'suggest',query).expect(502);assert.equal(await db('content_revisions').count('* as n').first().then(r=>Number(r.n)),0);
 reply=async()=>({reply:'Please clarify.',value:null});for(let i=0;i<19;i++)await post(admin,'suggest',query).expect(200);
 await post(admin,'suggest',query).expect(429);assert.equal(calls.length,20);
});
test('personal AI exposes sanitized billing and length guidance but keeps unexpected errors private',async()=>{
 const admin=await login();await connect(admin);
 reply=input=>require('../src/editor-ai').createEditorAi({fetch:async()=>Response.json({error:{code:'insufficient_quota',message:apiKey}},{status:429})}).suggest(input);
 let response=await post(admin,'suggest',query).expect(502);assert.match(response.body.error,/no available API credit/);assert.equal(response.body.code,'billing');assert.ok(!JSON.stringify(response.body).includes(apiKey));
 reply=async()=>({reply:'OK',value:'x'.repeat(121)});response=await post(admin,'suggest',query).expect(502);assert.match(response.body.error,/121 characters.*120/);assert.equal(response.body.code,'suggestion_too_long');
 reply=async()=>{throw Error(apiKey);};response=await post(admin,'suggest',query).expect(500);assert.equal(response.body.error,'We could not complete this request. Please try again.');assert.ok(!JSON.stringify(response.body).includes(apiKey));
});

test('code proposals keep viewer, edit-mode, CSRF and source-consent boundaries',async()=>{
 await request(app).get('/api/content/ai/code/status').expect(401);
 const viewer=await login('viewer');await viewer.agent.get('/api/content/ai/code/status').expect(403);
 const editor=await login('editor',false);await editor.agent.get('/api/content/ai/code/status').expect(403);
 await editor.agent.post('/admin/edit-mode').type('form').send({_csrf:editor.csrf,return_to:'/'}).expect(303);
 await editor.agent.get('/api/content/ai/code/status').expect(200);
 await editor.agent.post('/api/content/ai/code/proposals').send({}).expect(403);
 await connect(editor);await post(editor,'code/proposals',{...query,codeConsent:false}).expect(400);
 await post(editor,'code/proposals',{...query,prompt:'Contact private@example.test',codeConsent:true}).expect(400);
 await post(editor,'code/proposals/1/deploy',{head:'a'.repeat(40),confirmation:'yes'}).expect(400);
 assert.equal(githubCalls.length,0);
});

test('an editor can approve only the recorded, unchanged, validated revision; deployment retries do not remerge',async()=>{
 const editor=await login('editor'),head='a'.repeat(40),base='b'.repeat(40),merge='c'.repeat(40);let merged=false,dispatches=0,valid=false,main=base;
 await require('../src/security').audit(db,editor.user.id,'site_change.proposed','site_change',null,{pr:12,head,base});
 githubReply=async(path,options)=>{
  if(path==='/pulls/12')return {number:12,state:merged?'closed':'open',draft:false,merged,merge_commit_sha:merged?merge:null,head:{sha:head,ref:'ai/site-11111111-1111-4111-8111-111111111111',repo:{full_name:'NickWhite0918/srca-intex-2026'}},base:{ref:'main'}};
  if(path==='/git/ref/heads/main')return {object:{sha:main}};
  if(path.startsWith('/actions/workflows/site-validation.yml/runs'))return {workflow_runs:[{head_sha:head,pull_requests:[{number:12}],status:'completed',conclusion:valid?'success':'failure'}]};
  if(path==='/pulls/12/merge'){merged=true;main=merge;assert.equal(options.body.sha,head);return {merged:true,sha:merge};}
  if(path.startsWith('/actions/workflows/site-deploy.yml/runs'))return {workflow_runs:[]};
  if(path==='/actions/workflows/site-deploy.yml/dispatches'){dispatches++;if(dispatches===1)throw Error(apiKey);assert.equal(options.body.inputs.source_sha,merge);return null;}
  throw Error(path);
 };
 await post(editor,'code/proposals/12/deploy',{head,confirmation:'DEPLOY LIVE'}).expect(409);assert.equal(merged,false);
 valid=true;main='d'.repeat(40);await post(editor,'code/proposals/12/deploy',{head,confirmation:'DEPLOY LIVE'}).expect(409);main=base;
 const failed=await post(editor,'code/proposals/12/deploy',{head,confirmation:'DEPLOY LIVE'}).expect(502);assert.match(failed.body.error,/merged but deployment/);assert.ok(!failed.text.includes(apiKey));assert.equal(merged,true);
 await post(editor,'code/proposals/12/deploy',{head,confirmation:'DEPLOY LIVE'}).expect(200);
 assert.equal(githubCalls.filter(c=>c.path==='/pulls/12/merge').length,1);assert.equal(dispatches,2);
 assert.equal((await db('audit_events').where({action:'site_change.approved'})).length,1);
 await post(editor,'code/proposals/99/deploy',{head,confirmation:'DEPLOY LIVE'}).expect(404);
});
