const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),crypto=require('node:crypto'),request=require('supertest');
const {loadConfig}=require('../src/config'),{createDatabase}=require('../src/db'),{createApp}=require('../src/app');
const {hashPassword,encrypt,newMfaSecret,totp}=require('../src/security');
const crm=require('../src/crm'),access=require('../src/access'),roles=require('../src/roles'),staff=require('../src/staff');
const rel=require('../src/relationships');
const connection=process.env.TEST_DATABASE_URL;if(!connection||!new URL(connection).pathname.endsWith('_test'))throw Error('Use a dedicated _test database.');
let db,app,store,config,users,encoded;
const password=crypto.randomBytes(24).toString('hex');
const csrf=html=>html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
async function login(key){const u=users[key],agent=request.agent(app);await db('staff_users').where({id:u.id}).update({mfa_last_counter:null});const p=await agent.get('/login');await agent.post('/login').type('form').send({_csrf:csrf(p.text),email:u.email,password}).expect(302);const m=await agent.get('/login/mfa');await agent.post('/login/mfa').type('form').send({_csrf:csrf(m.text),token:totp(u.email,u.secret).generate()}).expect(302);const home=await agent.get('/admin').expect(200);return {agent,token:csrf(home.text)};}
const lead=(name,owner)=>({display_name:name,email:name.toLowerCase()+'@example.test',country:'Test country',type:'donor',owner_id:owner,status:'New'});
before(async()=>{config=loadConfig({DATABASE_URL:connection,DB_SSL:'false',SESSION_SECRET:crypto.randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex')});db=createDatabase(config);await db.migrate.latest();encoded=await hashPassword(password);const runtime=createApp({config,db,external:{rate:async()=>null,weather:async()=>null}});app=runtime.app;store=runtime.sessionStore;});
beforeEach(async()=>{
 await db.raw('TRUNCATE staff_users, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');
 for(const [slug,p]of Object.entries(access.PRESETS))if(slug!=='admin')await db('staff_roles').where({slug}).update({permissions:JSON.stringify(p.permissions),name:p.name,version:1,updated_by:null,deleted_at:null,deleted_by:null});
 await db('communication_settings').insert({id:1}).onConflict('id').merge({slack_enabled:false,webhook_encrypted:null,slack_join_url:null});
 await require('../db/migrations/202612010005_communications').seedTemplates(db);
 users={};for(const [key,role]of Object.entries({admin:'admin',manager:'crm-manager',alice:'relationship-staff',bob:'relationship-staff',field:'field-worker',reviewer:'field-reviewer',content:'content-editor',viewer:'viewer'})){const secret=newMfaSecret();const [u]=await db('staff_users').insert({id:crypto.randomUUID(),email:key+'@example.test',display_name:key,role,password_hash:encoded,mfa_secret:encrypt(secret,config.encryptionKey)}).returning('*');users[key]={...u,secret};}
});
after(async()=>{await store?.close();await db?.destroy();});

test('compact work pages combine tools without expanding role visibility',async()=>{
 const admin=await login('admin'),field=await login('field'),alice=await login('alice'),content=await login('content');
 await admin.agent.get('/admin/guide').expect(303).expect('Location','/admin/settings');
 const guide=await admin.agent.get('/admin/settings').expect(200);assert.match(guide.text,/Private Slack incoming webhook URL/);assert.doesNotMatch(guide.text,/class="template-editor"/);
 const help=await admin.agent.get('/admin/help').expect(200);assert.doesNotMatch(help.text,/Private Slack incoming webhook URL/);
 const contentSettings=await content.agent.get('/admin/settings').expect(200);assert.doesNotMatch(contentSettings.text,/Turn Edit Text on/);assert.match((await content.agent.get('/admin/content').expect(200)).text,/Turn Edit Text on/);assert.doesNotMatch(contentSettings.text,/Private Slack incoming webhook URL/);
 await field.agent.get('/admin/settings').expect(403);
 const donor=await admin.agent.get('/admin/contacts?view=board').expect(200);assert.match(donor.text,/class="template-editor"/);assert.doesNotMatch(donor.text,/Private Slack incoming webhook URL/);assert.doesNotMatch(donor.text,/workspace-tabs/);
 const team=await admin.agent.get('/admin/team').expect(200);assert.match(team.text,/id="invite-dialog"/);assert.match(team.text,/class="team-columns"/);assert.match(team.text,/class="compact-role"/);await admin.agent.get('/admin/review').expect(200);
 const leadTeam=await alice.agent.get('/admin/team').expect(200);assert.match(leadTeam.text,/Lead team Slack/);assert.doesNotMatch(leadTeam.text,/id="invite-dialog"|class="team-columns"|id="roles"/);
 for(const section of ['pages','photos','businesses','stories']){const page=await content.agent.get('/admin/content?section='+section).expect(200);assert.equal((page.text.match(/<table/g)||[]).length,1);assert.match(page.text,/name="section"/);}
 for(const session of [field,alice,content])for(const url of ['/admin/staff','/admin/roles','/admin/audit','/admin/communications?section=settings','/admin/communications?section=templates'])await session.agent.get(url).expect(403);
 await field.agent.get('/admin/team').expect(403);await content.agent.get('/admin/team').expect(403);
 for(const status of ['pending','approved','rejected'])await field.agent.get('/admin/review?status='+status).expect(200);
 await field.agent.get('/admin/review?status=conflict').expect(403);
 const save=await admin.agent.post('/admin/communications/templates/donor').type('form').send({_csrf:admin.token,version:0,subject:'',email_body:'',sms_body:''}).expect(400);assert.match(save.text,/class="template-editor"/);assert.doesNotMatch(save.text,/Private Slack incoming webhook URL/);
});

test('single-capability roles keep directory, transaction, CRM and team data separate on shared pages',async()=>{
 const id=crypto.randomUUID();await db('contacts').insert({id,email:'private-directory@example.test',display_name:'DirectoryOnly',country:'Test',type:'donor',status:'New',owner_id:users.field.id});
 await db('staff_users').where({id:users.field.id}).update({permission_override:JSON.stringify({'donors.view':true})});
 const directory=await login('field');const page=await directory.agent.get('/admin/contacts?view=board').expect(200);assert.doesNotMatch(page.text,/DirectoryOnly|private-directory@example.test|id="crm-board-region"|id="templates"/);await directory.agent.get('/admin/contacts/'+id).expect(403);await directory.agent.get('/admin/team').expect(403);
 await db('donations').insert({id:crypto.randomUUID(),stripe_session_id:'cs_test_capability',frequency:'once',amount_cents:1234,currency:'usd',contact_id:id,livemode:true});
 await db('staff_users').where({id:users.field.id}).update({permission_override:JSON.stringify({'donations.view':true})});
 const gifts=await login('field');const transactions=await gifts.agent.get('/admin/contacts?view=board').expect(200);assert.doesNotMatch(transactions.text,/12.34|DirectoryOnly|id="crm-board-region"|id="templates"/);await gifts.agent.get('/api/crm/board').expect(403);
 await db('staff_users').where({id:users.field.id}).update({permission_override:JSON.stringify({'crm.contact':true})});const slack=await login('field');assert.doesNotMatch((await slack.agent.get('/admin/team').expect(200)).text,/class="team-columns"|Private invitation link|Private Slack incoming webhook/);await slack.agent.get('/admin/contacts?view=board').expect(403);
});

test('confirmed gifts create New leads, select thank-you drafts and preserve repeat ownership/history',async()=>{
 const {recordDonation}=require('../src/donations'),messages=require('../src/communications');
 const first=await crm.saveContact(db,users.admin,null,{...lead('GiftLead',users.alice.id),status:'In conversation'});
 const gift=(suffix,email)=>({id:'cs_test_compact'+suffix,status:'complete',payment_status:'paid',mode:'payment',amount_total:1500,currency:'usd',livemode:true,customer_details:{name:'Synthetic donor',...(email?{email}:{}),address:{country:'SB'}}});
 const one=await recordDonation(db,gift('One',' GIFTLEAD@EXAMPLE.TEST '));assert.equal(one.contact_id,first.id);let c=await db('contacts').where({id:first.id}).first();assert.equal(c.status,'In conversation');assert.equal(c.owner_id,users.alice.id);assert.equal((await messages.drafts(db,c)).type,'donation');
 await crm.setArchived(db,users.admin,c.id,c.version,true);await recordDonation(db,gift('Two','giftlead@example.test'));c=await db('contacts').where({id:c.id}).first();assert.equal(c.status,'New');assert.equal(c.archived_at,null);assert.equal(c.owner_id,users.alice.id);assert.equal((await db('donations').where({contact_id:c.id})).length,2);
 const notes=(await db('contact_notes').where({contact_id:c.id})).length;await recordDonation(db,gift('Two','giftlead@example.test'));assert.equal((await db('contact_notes').where({contact_id:c.id})).length,notes);
 const newGift=await recordDonation(db,gift('New','new-gift@example.test'));assert.equal((await db('contacts').where({id:newGift.contact_id}).first()).status,'New');
 const unidentified=await recordDonation(db,gift('Unknown',null));const unknown=await db('contacts').where({id:unidentified.contact_id}).first();assert.equal(unknown.email,null);assert.equal(unknown.status,'New');assert.equal((await messages.drafts(db,unknown)).emailEnabled,false);
 const alice=await login('alice');const board=await alice.agent.get('/admin/contacts?view=board').expect(200);assert.match(board.text,/class="giving-summary"/);assert.match(board.text,/GiftLead/);assert.doesNotMatch(board.text,/new-gift@example.test/);
});

test('role deletion reviews reassignment, rejects races and protects Admin; restore does not revive invitations',async()=>{
 const admin=await login('admin'),alice=await login('alice'),viewer=await login('viewer');
 await viewer.agent.get('/admin/roles/relationship-staff/delete').expect(403);
 await admin.agent.get('/admin/roles/admin/delete').expect(403);
 await admin.agent.get('/admin/roles/relationship-staff/delete').expect(200);
 const invite=await staff.invite(db,users.admin,{email:'delete-test@example.test',display_name:'Synthetic invite',role:'relationship-staff'});
 const input={version:1,replacement:'viewer',review:'yes'};
 const detail=await roles.deletionReview(db,'relationship-staff',input);
 await assert.rejects(roles.remove(db,users.admin,'relationship-staff',{...input,impact:detail.impact,confirm:'yes',confirm_name:'Wrong'}),e=>e.status===400);
 await admin.agent.post('/admin/roles/relationship-staff/delete').type('form').send({...input,impact:detail.impact,confirm:'yes',confirm_name:'Relationship staff'}).expect(403);
 await db('staff_users').where({id:users.bob.id}).increment('version',1);
 await assert.rejects(roles.remove(db,users.admin,'relationship-staff',{...input,impact:detail.impact,confirm:'yes',confirm_name:'Relationship staff'}),e=>e.status===409);
 const fresh=await roles.deletionReview(db,'relationship-staff',input);
 await admin.agent.post('/admin/roles/relationship-staff/delete').type('form').send({_csrf:admin.token,...input,impact:fresh.impact,confirm:'yes',confirm_name:'Relationship staff'}).expect(303);
 assert.equal((await db('staff_users').where({id:users.alice.id}).first()).role,'viewer');
 await alice.agent.get('/admin').expect(302);
 assert.equal((await roles.list(db)).some(r=>r.slug==='relationship-staff'),false);
 await assert.rejects(staff.lookupInvitation(db,invite.token),/invalid/);
 await assert.rejects(staff.invite(db,users.admin,{email:'unavailable@example.test',display_name:'Synthetic',role:'relationship-staff'}),/available role/);
 const deleted=await db('staff_roles').where({slug:'relationship-staff'}).first();
 await roles.restore(db,users.admin,deleted.slug,{version:deleted.version});
 assert.equal((await db('staff_users').where({id:users.alice.id}).first()).role,'viewer');
 await assert.rejects(staff.lookupInvitation(db,invite.token),/invalid/);
});

test('assigned/shared CRM scope applies to board/list counts, APIs, direct URLs, writes and donor history',async()=>{
 const a=await crm.saveContact(db,users.admin,null,lead('AliceLead',users.alice.id));const b=await crm.saveContact(db,users.admin,null,lead('BobLead',users.bob.id));
 const alice=await login('alice'),manager=await login('manager');
 const board=await alice.agent.get('/admin/contacts?view=board').expect(200);assert.match(board.text,/AliceLead/);assert.doesNotMatch(board.text,/BobLead/);
 assert.equal((await alice.agent.get('/api/crm/contacts')).body.total,1);assert.equal((await alice.agent.get('/api/crm/board?q=BobLead')).body.total,0);
 assert.doesNotMatch((await alice.agent.get('/admin/contacts?view=list')).text,/BobLead/);
 await alice.agent.get('/admin/contacts/'+b.id).expect(404);await alice.agent.get('/admin/contacts/'+b.id+'/edit').expect(404);
 await alice.agent.post('/api/crm/contacts/'+b.id+'/stage').send({status:'Contacted',version:1}).set('X-CSRF-Token',alice.token).expect(404);
 await alice.agent.post('/admin/contacts/'+a.id).type('form').send({_csrf:alice.token,...lead('AliceLead',users.bob.id),version:1}).expect(403);
 await alice.agent.post('/admin/contacts/'+a.id+'/sharing').type('form').send({_csrf:alice.token,version:1,staff_id:users.bob.id,access:'edit'}).expect(403);
 await manager.agent.post('/admin/contacts/'+b.id+'/sharing').type('form').send({_csrf:manager.token,version:1,staff_id:users.alice.id,access:'view'}).expect(303);
 const read=await alice.agent.get('/admin/contacts/'+b.id).expect(200);assert.doesNotMatch(read.text,/id="draft-composer"|>Edit contact</);
 await alice.agent.post('/api/crm/contacts/'+b.id+'/stage').send({status:'Contacted',version:2}).set('X-CSRF-Token',alice.token).expect(404);
 await manager.agent.post('/admin/contacts/'+b.id+'/sharing').type('form').send({_csrf:manager.token,version:1,staff_id:users.alice.id,access:'edit'}).expect(409);
 await manager.agent.post('/admin/contacts/'+b.id+'/sharing').type('form').send({_csrf:manager.token,version:2,staff_id:users.alice.id,access:'edit'}).expect(303);
 await alice.agent.post('/api/crm/contacts/'+b.id+'/stage').send({status:'Contacted',version:3}).set('X-CSRF-Token',alice.token).expect(200);
 for(const [c,n]of [[a,2],[b,1]])for(let i=0;i<n;i++)await db('donations').insert({id:crypto.randomUUID(),stripe_session_id:'cs_test_'+crypto.randomBytes(8).toString('hex'),frequency:'once',amount_cents:1500,currency:'usd',contact_id:c.id,livemode:true});
 const directory=await alice.agent.get('/admin/donors?repeat=yes').expect(200);assert.match(directory.text,/AliceLead/);assert.doesNotMatch(directory.text,/BobLead/);
 assert.match((await alice.agent.get('/admin/contacts/'+a.id)).text,/Donation history/);
 await manager.agent.post('/admin/contacts/'+b.id+'/sharing').type('form').send({_csrf:manager.token,version:4,staff_id:users.alice.id,access:'remove'}).expect(303);
 await alice.agent.get('/admin/contacts/'+b.id).expect(404);assert.equal((await rel.donationQuery(db,await access.load(db,users.alice))).length,2);
 await manager.agent.get('/admin/staff').expect(403);await alice.agent.get('/admin/contacts/export').expect(403);
 const unassigned=await crm.saveContact(db,users.admin,null,lead('UnassignedLead',''));
 await rel.share(db,users.manager,unassigned.id,{version:1,staff_id:users.alice.id,access:'edit'});
 await alice.agent.post('/admin/contacts/'+unassigned.id).type('form').send({_csrf:alice.token,...lead('UnassignedLead',''),version:2}).expect(303);
 assert.equal((await db('contacts').where({id:unassigned.id}).first()).owner_id,null,'editing a shared unassigned lead must not claim it');
});

test('only lead-contact roles receive Slack guidance; field, content and viewer access stay separate',async()=>{
 const alice=await login('alice'),field=await login('field'),content=await login('content'),viewer=await login('viewer');
 await alice.agent.get('/admin/team-chat').expect(200);
 for(const s of [field,content,viewer]){await s.agent.get('/admin/team-chat').expect(403);assert.doesNotMatch((await s.agent.get('/admin')).text,/Lead team Slack|Join SRCA Slack/);await s.agent.get('/admin/contacts?view=board').expect(403);await s.agent.get('/admin/donors').expect(403);}
 assert.equal((await field.agent.get('/api/field/bootstrap')).body.canSubmit,true);await viewer.agent.get('/api/field/bootstrap').expect(403);
 await content.agent.get('/admin/content').expect(200);await content.agent.post('/admin/content/'+crypto.randomUUID()+'/publish').type('form').send({_csrf:content.token}).expect(403);
 await field.agent.post('/admin/entries/'+crypto.randomUUID()+'/review').type('form').send({_csrf:field.token,status:'approved',version:1}).expect(403);
 const initiative={id:crypto.randomUUID(),slug:'test-'+crypto.randomUUID(),name:'Synthetic site',kind:'project',pillar_id:'education'};await db('pillars').insert({id:'education',name:'Education'}).onConflict('id').ignore();await db('initiatives').insert(initiative);
 const own=crypto.randomUUID(),other=crypto.randomUUID();for(const [id,who]of [[own,'field'],[other,'reviewer']])await db('field_entries').insert({id,initiative_id:initiative.id,recorded_by:users[who].id,occurred_on:'2026-12-01',entry_type:'visit',location_unavailable_reason:'Synthetic test',submission_hash:'test'});
 await field.agent.get('/admin/entries/'+own).expect(200);await field.agent.get('/admin/entries/'+other).expect(404);
 const photo=crypto.randomUUID();await db('entry_assets').insert({id:photo,entry_id:other,alt_text:'Synthetic',has_people:false,object_key:'not-read.webp',uploaded_at:new Date()});await field.agent.get('/admin/media/'+photo).expect(404);
});

test('custom roles are reusable, versioned, confirmed and immediately revoke old sessions; Admin is immutable',async()=>{
 const admin=await login('admin'),alice=await login('alice');
 await admin.agent.get('/admin/roles').expect(200);await admin.agent.get('/admin/roles/new').expect(200);await admin.agent.get('/admin/roles/admin/edit').expect(403);
 await admin.agent.post('/admin/roles/save').type('form').send({name:'No CSRF',confirm:'yes'}).expect(403);
 await admin.agent.post('/admin/roles/save').type('form').send({_csrf:admin.token,name:'No confirmation'}).expect(400);
 const review=await admin.agent.post('/admin/roles/review').type('form').send({_csrf:admin.token,name:'Lead reader',permissions:['crm.view']}).expect(200);assert.match(review.text,/Confirm role permissions/);
 const slug=await roles.save(db,users.admin,null,{name:'Reusable lead reader',permissions:['crm.view'],confirm:'yes'});assert.match(slug,/^custom-/);
 await roles.save(db,users.admin,'relationship-staff',{name:'Relationship staff',permissions:['crm.view','crm.edit'],version:1,confirm:'yes',impact:(await roles.review(db,'relationship-staff',{name:'Relationship staff',version:1})).impact});
 await alice.agent.get('/admin').expect(302);await assert.rejects(roles.save(db,users.admin,'relationship-staff',{name:'Stale',version:1,confirm:'yes'}),e=>e.status===409);
 await assert.rejects(roles.save(db,users.admin,'admin',{name:'Restricted',version:1,confirm:'yes'}),/cannot be edited/);
 await assert.rejects(db('staff_roles').where({slug:'admin'}).update({permissions:'{}'}),/permanently protected/);
 assert.equal(access.can({role:'admin',permissions:{},permission_override:{}},'crm.contact'),true);
 await assert.rejects(staff.changeAccess(db,users.admin,users.admin.id,{role:'viewer',active:'true',version:1}),/another administrator/);
});

test('personal exceptions do not alter reusable roles, and role preview blocks every write without changing Admin',async()=>{
 const admin=await login('admin');const original=await db('staff_roles').where({slug:'viewer'}).first();
 await staff.changeAccess(db,users.admin,users.viewer.id,{role:'viewer',active:'true',version:1,permission_mode:'custom',permissions:['crm.view','crm.contact']});
 assert.deepEqual((await db('staff_roles').where({slug:'viewer'}).first()).permissions,original.permissions);
 const viewer=await login('viewer');await viewer.agent.get('/admin/team-chat').expect(200);
 await staff.changeAccess(db,users.admin,users.viewer.id,{role:'viewer',active:'true',version:2,permission_mode:'custom',permissions:['crm.create']});
 const intake=await login('viewer');await intake.agent.get('/admin/team-chat').expect(403);
 await intake.agent.post('/admin/contacts').type('form').send({_csrf:intake.token,...lead('IntakeLead',users.viewer.id)}).expect(303);
 assert.equal((await db('contacts').where({email:'intakelead@example.test'}).first()).owner_id,users.viewer.id);
 await admin.agent.get('/admin/staff').expect(200);
 await admin.agent.post('/admin/roles/preview').type('form').send({_csrf:admin.token,role:'field-worker'}).expect(303);
 const preview=await admin.agent.get('/admin').expect(200);assert.match(preview.text,/Read-only role preview/);assert.doesNotMatch(preview.text,/>Lead team Slack</);
 await admin.agent.get('/admin/team-chat').expect(403);await admin.agent.post('/api/field/entries').set('X-CSRF-Token',admin.token).send({}).expect(403);
 assert.equal((await admin.agent.get('/api/field/bootstrap')).body.canSubmit,false);
 await admin.agent.post('/admin/roles/preview/stop').type('form').send({_csrf:admin.token}).expect(303);await admin.agent.get('/admin/roles').expect(200);
 assert.equal((await db('staff_users').where({id:users.admin.id}).first()).role,'admin');
});
