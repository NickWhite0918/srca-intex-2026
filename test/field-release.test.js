const {test,before,after,beforeEach}=require('node:test');
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const request=require('supertest');
const {loadConfig}=require('../src/config'),{createDatabase}=require('../src/db'),{createApp}=require('../src/app');
const {hashPassword,encrypt,newMfaSecret,totp}=require('../src/security');
const {submitEntry,validateEntry,publicMetrics,reviewEntry}=require('../src/services');
const {resolveConflict}=require('../src/conflicts');
const customer=require('../src/customer-messages'),crm=require('../src/crm');
const {createExternal}=require('../src/external');
const connection=process.env.TEST_DATABASE_URL;
if(!connection||!new URL(connection).pathname.endsWith('_test'))throw Error('Use a dedicated _test database.');
let db,app,sessionStore,config,dir,users,password;
const projects={education:crypto.randomUUID(),household:crypto.randomUUID(),business:crypto.randomUUID()};
const csrf=html=>html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
const cookie=(response,name)=>response.headers['set-cookie']?.findLast(v=>v.startsWith(name+'='))?.split(';')[0];
before(async()=>{
 dir=await fs.mkdtemp(path.join(os.tmpdir(),'srca-field-release-'));
 config=loadConfig({DATABASE_URL:connection,DB_SSL:'false',SESSION_SECRET:crypto.randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex'),UPLOAD_DIRECTORY:dir});
 db=createDatabase(config);await db.migrate.latest();await require('../db/seed').seed(db);
 for(const [kind,id] of Object.entries(projects))await db('initiatives').insert({id,slug:'field-test-'+kind,name:'Synthetic '+kind,pillar_id:kind==='education'?'education':kind==='business'?'job-creation':'basic-needs',kind:kind==='business'?'business':'project',locality:'Test office',summary:'Synthetic test project',is_demo:false}).onConflict('slug').ignore();
 for(const kind of Object.keys(projects))projects[kind]=(await db('initiatives').where({slug:'field-test-'+kind}).first('id')).id;
 ({app,sessionStore}=createApp({config,db,external:createExternal({fetch:async()=>{throw Error('offline');}})}));
 password=crypto.randomBytes(24).toString('hex');
});
beforeEach(async()=>{
 await db.raw('TRUNCATE staff_users,contacts,field_entries,audit_events,sessions,request_limits RESTART IDENTITY CASCADE');
 await db('initiatives').whereIn('id',require('../db/seed').examples.map(i=>i.id)).update({is_demo:true});
 await db('customer_message_settings').insert({id:1}).onConflict('id').ignore();
 const encoded=await hashPassword(password);users={};
 for(const role of ['admin','editor','field-worker','viewer']){const secret=newMfaSecret();const user={id:crypto.randomUUID(),email:role+'@example.test',display_name:role,role,password_hash:encoded,mfa_secret:encrypt(secret,config.encryptionKey),auth_version:1};await db('staff_users').insert(user);users[role]={...user,secret};}
});
after(async()=>{await sessionStore?.close();await db?.destroy();await fs.rm(dir,{recursive:true,force:true});});
async function login(role='admin',remember=false){
 const agent=request.agent(app),user=users[role];const page=await agent.get('/login').expect(200);
 await agent.post('/login').type('form').send({_csrf:csrf(page.text),email:user.email,password,remember_field:remember?'yes':'',next:'field'}).expect(302);
 const mfa=await agent.get('/login/mfa').expect(200);
 const response=await agent.post('/login/mfa').type('form').send({_csrf:csrf(mfa.text),token:totp(user.email,user.secret).generate()}).expect(302);
 return {agent,user,response};
}
const activity=extra=>({id:crypto.randomUUID(),initiativeId:projects.education,type:'activity',formVersion:2,date:'2026-11-30',activityKind:'education',activitySummary:'Provided school supplies.',supportKind:'supplies',peopleServed:4,schoolTerm:'Term 3',locationUnavailableReason:'School office; GPS unavailable',photos:[],consents:[],...extra});
test('30-day remembered field credential survives loss of short session but never opens admin',async()=>{
 const {response}=await login('field-worker',true),field=cookie(response,'srca.field');assert(field);
 assert.match(response.headers['set-cookie'].findLast(v=>v.startsWith('srca.field=')),/Max-Age=2592000/);
 const stored=await db('field_devices').first();assert(!JSON.stringify(stored).includes(field.split('=')[1]));
 const boot=await request(app).get('/api/field/bootstrap').set('Cookie',field).expect(200);assert.equal(boot.body.user.id,users['field-worker'].id);assert(boot.body.fieldDevice);
 const sid=cookie(boot,'srca.sid');
 await request(app).get('/admin').set('Cookie',[field,sid]).expect(302);
 await request(app).get('/field/').set('Cookie',field).expect(200);
 await request(app).post('/api/field/entries').set('Cookie',[field,sid]).send(activity()).expect(403);
 await request(app).post('/api/field/entries').set('Cookie',[field,sid]).set('X-CSRF-Token',boot.body.csrf).send(activity()).expect(201);
});
test('remembered phones expire, revoke on account changes and can be forgotten without deleting work',async()=>{
 const {response}=await login('editor',true),field=cookie(response,'srca.field');
 let boot=await request(app).get('/api/field/bootstrap').set('Cookie',field).expect(200),sid=cookie(boot,'srca.sid');
 await request(app).post('/api/field/device/forget').set('Cookie',[field,sid]).set('X-CSRF-Token',boot.body.csrf).send({}).expect(200);
 await request(app).get('/api/field/bootstrap').set('Cookie',field).expect(401);
 await db('field_devices').update({revoked_at:null,expires_at:new Date(Date.now()-1000)});
 await request(app).get('/api/field/bootstrap').set('Cookie',field).expect(401);
 await db('field_devices').update({expires_at:new Date(Date.now()+86400000)});
 await db('staff_users').where({id:users.editor.id}).update({auth_version:2});
 await request(app).get('/api/field/bootstrap').set('Cookie',field).expect(401);
 await request(app).get('/api/field/bootstrap').set('Cookie','srca.field='+'f'.repeat(64)).expect(401);
});
test('viewer cannot acquire a remembered submitting identity and ordinary login stays short',async()=>{
 const {response}=await login('viewer',true);assert(!cookie(response,'srca.field')||cookie(response,'srca.field')==='srca.field=');
 assert.equal(Number((await db('field_devices').count('* as n').first()).n),0);
});
test('one activity preserves counts, approval gates, legacy receipts and conflict details',async()=>{
 const first=activity();await submitEntry(db,users.editor,first);assert.equal((await publicMetrics(db)).people,0);
 await reviewEntry(db,users.admin,first.id,'approved',1);
 assert.equal((await publicMetrics(db)).people,4);assert.equal((await publicMetrics(db)).visits,1);
 assert.equal((await submitEntry(db,users.editor,first)).duplicate,true);
 const newer={...first,activitySummary:'Corrected supplies report',peopleServed:5,nextSteps:'Check next term'};
 const conflict=await submitEntry(db,users.editor,newer);assert(conflict.conflict);
 await resolveConflict(db,users.admin,conflict.conflictId,{choice:'incoming',version:2,note:'Checked synthetic correction'});
 const saved=await db('field_entries').where({id:first.id}).first();assert.equal(saved.people_served,5);assert.equal(saved.activity_summary,newer.activitySummary);assert.equal(saved.next_steps,newer.nextSteps);assert.equal(saved.status,'pending');
 const legacy={id:crypto.randomUUID(),initiativeId:projects.education,type:'visit',date:'2026-11-30',locationUnavailableReason:'Office',photos:[],consents:[]};
 const validated=validateEntry(legacy);assert(!Object.hasOwn(validated,'formVersion'));await submitEntry(db,users.editor,legacy);assert((await submitEntry(db,users.editor,legacy)).duplicate);
});
test('activity validation and project matching reject examples, hidden metrics and invalid monthly reports',async()=>{
 assert.throws(()=>validateEntry(activity({peopleServed:-1})),/people supported/);
 assert.throws(()=>validateEntry(activity({activitySummary:''})),/what happened/);
 const check=validateEntry(activity({activityKind:'check_in',peopleServed:99}));assert.equal(check.peopleServed,null);
 await assert.rejects(submitEntry(db,users.editor,activity({initiativeId:projects.household})),/education project/);
 await assert.rejects(submitEntry(db,users.editor,activity({initiativeId:require('../db/seed').examples[0].id})),/example/);
 const business=activity({initiativeId:projects.business,type:'business_metrics',reportingMonth:'2026-11',employees:3,hours:150,monthlyRevenue:500});
 await submitEntry(db,users.editor,business);assert.equal((await db('field_entries').where({id:business.id}).first()).reporting_month,'2026-11');
 assert.throws(()=>validateEntry({...business,reportingMonth:'2026-12'}),/reporting month/);
 const {agent}=await login();const boot=(await agent.get('/api/field/bootstrap').expect(200)).body;
 assert(!boot.initiatives.some(i=>i.name.startsWith('Example')));
 const page=await agent.get('/admin/review').expect(200);await agent.post('/admin/field/projects').type('form').send({_csrf:csrf(page.text),name:'Real-test program '+crypto.randomUUID().slice(0,8),kind:'project',pillar:'education',locality:'Synthetic locality',confirm:'yes'}).expect(303);
 const nonAdmin=await login('editor');const nonAdminPage=await nonAdmin.agent.get('/admin/review').expect(200);await nonAdmin.agent.post('/admin/field/projects').type('form').send({_csrf:csrf(nonAdminPage.text),name:'Forbidden project',kind:'project',pillar:'education',confirm:'yes'}).expect(403);
 const review=(await agent.get('/admin/entries/'+business.id).expect(200)).text;assert.match(review,/2026-11/);
});
test('assigned-staff notices reuse Resend, avoid duplicate acknowledgments and skip self-assignment',async()=>{
 const key=Buffer.from(crypto.hkdfSync('sha256',config.encryptionKey,Buffer.alloc(0),Buffer.from('srca-customer-messages-v1'),32));
 await db('customer_message_settings').where({id:1}).update({email_enabled:true,on_inquiry:false,on_staff_assignment:true,on_staff_inquiry:true,from_email:'sender@example.test',email_sender_verified:true,resend_key_encrypted:encrypt('synthetic-provider-key',key)});
 const lead=await crm.saveContact(db,users.admin,null,{display_name:'Private lead name',email:'lead@example.test',country:'Solomon Islands',type:'business',organization:'',organization_role:'',phone:'',status:'New',owner_id:users.editor.id});
 assert.equal(Number((await db('customer_message_outbox').count('* as n').first()).n),1);
 const sent=[];await customer.deliverOne(db,config,async(url,options)=>{sent.push({url,...JSON.parse(options.body)});return {ok:true,status:200,json:async()=>({id:'synthetic-email'})};});
 assert.equal(sent[0].url,'https://api.resend.com/emails');assert.deepEqual(sent[0].to,[users.editor.email]);assert(!JSON.stringify(sent).includes('Private lead name'));assert(!JSON.stringify(sent).includes('lead@example.test'));
 await crm.assignOwner(db,users.admin,lead.id,users.admin.id,lead.version);assert.equal(Number((await db('customer_message_outbox').count('* as n').first()).n),1);
});
