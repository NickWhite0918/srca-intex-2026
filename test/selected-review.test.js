const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),crypto=require('node:crypto'),request=require('supertest');
const {loadConfig}=require('../src/config'),{createDatabase}=require('../src/db'),{createApp}=require('../src/app');
const {hashPassword,newMfaSecret,encrypt,totp}=require('../src/security');
const {seed}=require('../db/seed');
const connection=process.env.TEST_DATABASE_URL;
if(!connection||!new URL(connection).pathname.endsWith('_test'))throw Error('Use a dedicated _test database.');
const password=crypto.randomBytes(24).toString('hex');
let db,app,store,config,admin;
const csrf=html=>html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
before(async()=>{config=loadConfig({DATABASE_URL:connection,DB_SSL:'false',SESSION_SECRET:crypto.randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex')});db=createDatabase(config);await db.migrate.latest();await seed(db);const runtime=createApp({config,db,external:{rate:async()=>null,weather:async()=>null}});app=runtime.app;store=runtime.sessionStore;});
beforeEach(async()=>{await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');await db('communication_settings').insert({id:1}).onConflict('id').ignore();await db('customer_message_settings').insert({id:1}).onConflict('id').ignore();admin={id:crypto.randomUUID(),role:'admin',display_name:'Synthetic owner',email:'selected-admin@example.test'};await db('staff_users').insert({...admin,password_hash:await hashPassword(password)});});
after(async()=>{await store?.close();await db?.destroy();});
async function login(user){const secret=newMfaSecret();await db('staff_users').where({id:user.id}).update({mfa_secret:encrypt(secret,config.encryptionKey)});const agent=request.agent(app),start=await agent.get('/login');await agent.post('/login').type('form').send({_csrf:csrf(start.text),email:user.email,password}).expect(302);const mfa=await agent.get('/login/mfa');await agent.post('/login/mfa').type('form').send({_csrf:csrf(mfa.text),token:totp(user.email,secret).generate()}).expect(302);return agent;}
async function contact(name,owner=admin.id,status='New'){const row={id:crypto.randomUUID(),display_name:name,email:crypto.randomUUID()+'@example.test',type:'university',country:'Solomon Islands',owner_id:owner,status};await db('contacts').insert(row);return row;}
async function gift(lead){await db('donations').insert({id:crypto.randomUUID(),stripe_session_id:'cs_test_'+crypto.randomBytes(8).toString('hex'),frequency:'once',amount_cents:5000,contact_id:lead.id,livemode:false});}
test('either existing giving grant shows the same history without crossing lead ownership',async()=>{
 const lead=await contact('Owned supporter');await gift(lead);const other=await contact('Other supporter',null);await gift(other);
 for(const key of ['donors.view','donations.view']){const user={id:crypto.randomUUID(),email:crypto.randomUUID()+'@example.test',display_name:'Scoped staff',role:'viewer',permissions:{'crm.view':true,[key]:true}};const {permissions,...row}=user;await db('staff_users').insert({...row,permission_override:JSON.stringify(permissions),password_hash:await hashPassword(password)});await db('contacts').where({id:lead.id}).update({owner_id:user.id});const loaded=await require('../src/access').load(db,await db('staff_users').where({id:user.id}).first()),page=await require('../src/admin-pages').donorPage(db,loaded,{});assert.equal(page.giving.total,1);assert.equal(page.contacts.length,1);assert.equal(page.contacts[0].id,lead.id);const agent=await login(user);const detail=(await agent.get('/admin/contacts/'+lead.id).expect(200)).text;assert.match(detail,/50.00 USD/);await agent.get('/admin/contacts/'+other.id).expect(404);}
 const plain={id:admin.id,role:'viewer',permissions:{'crm.view':true,'crm.all':true}};assert.equal((await require('../src/admin-pages').donorPage(db,plain,{})).giving,null);
});
test('Closed leads leave every overdue queue while history remains intact',async()=>{
 const active=await contact('Active waiting'),closed=await contact('Closed waiting',admin.id,'Closed');
 for(const lead of [active,closed])await require('../src/inquiries').submitInquiry(db,{name:lead.display_name,email:lead.email,message:'Synthetic old inquiry',consent:'yes',source_page:'/contact'});
 await db('inquiries').update({created_at:new Date(Date.now()-20*86400000)});
 const crm=require('../src/crm'),page=await crm.contactPage(db,crm.filtersFrom({reply:'overdue'}),1,admin);assert.equal(page.total,1);assert.equal(page.contacts[0].id,active.id);
 const all=await crm.contactPage(db,crm.filtersFrom({}),1,admin);assert.equal(all.contacts.find(x=>x.id===closed.id).reply_overdue,false);
 const overview=await require('../src/dashboard').overview(db,admin);assert.equal(overview.needs.unanswered.overdue,1);assert.equal(overview.mine.overdue,1);assert.equal(await db('inquiries').where({contact_id:closed.id}).count('* as n').first().then(r=>Number(r.n)),1);
});
test('content filters paginate matching rows and include newer drafts over published versions',()=>{
 const {contentList}=require('../src/content-list');const data={pages:Array.from({length:61},(_,i)=>({key:'item-'+i,label:'Home '+i,group:'Page wording',path:'/',item:i===0?{id:'synthetic',published_number:1,latest:{number:2,state:'draft'}}:null})),photos:[],businesses:[],stories:[]};
 const first=contentList(data,'pages',{});assert.equal(first.contentTotal,61);assert.equal(first.contentRows.length,25);assert.equal(first.contentHasMore,true);assert.equal(contentList(data,'pages',{page:'3'}).contentRows.length,11);const draft=contentList(data,'pages',{site_page:'/',state:'draft'});assert.equal(draft.contentTotal,1);assert.equal(draft.contentRows[0].state.label,'Draft');assert.match(draft.contentQuery({page:2}),/state=draft/);
});
test('signed-in screens put evidence first, move editing to content and omit irrelevant giving',async()=>{
 const agent=await login(admin),lead=await contact('University without gifts');const detail=(await agent.get('/admin/contacts/'+lead.id).expect(200)).text;assert.doesNotMatch(detail,/>Giving<\/h2>/);
 const content=(await agent.get('/admin/content?site_page=%2F&state=unmodified').expect(200)).text;assert.match(content,/Turn Edit Text on/);assert.match(content,/work-table-scroll/);assert.doesNotMatch((await agent.get('/admin/settings').expect(200)).text,/Turn Edit Text on/);
 const project={id:crypto.randomUUID(),name:'Synthetic training',slug:'selected-'+crypto.randomUUID(),kind:'project',pillar_id:'job-creation',active:true,is_demo:false};await db('initiatives').insert(project);const id=crypto.randomUUID();await require('../src/services').submitEntry(db,admin,{id,initiativeId:project.id,type:'activity',formVersion:2,activityKind:'training',activitySummary:'Evidence before decision',date:'2026-11-30',locationUnavailableReason:'Indoor class',photos:[],consents:[],note:'Private context'});
 const report=(await agent.get('/admin/entries/'+id).expect(200)).text;assert.ok(report.indexOf('Evidence before decision')<report.indexOf('value="approved"'));assert.ok(report.indexOf('Photo consent')<report.indexOf('value="approved"'));assert.ok(report.indexOf('No photos were sent')<report.indexOf('value="approved"'));
 const inquiry=(await request(app).get('/contact').expect(200)).text;assert.match(inquiry,/class="inquiry-optional"/);assert.doesNotMatch(inquiry,/Privacy notice<\/a> 2026/);
});
