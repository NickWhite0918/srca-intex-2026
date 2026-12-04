// Focused UX regression: synthetic data in a dedicated _test database only.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const {loadConfig}=require('../src/config'),{createDatabase}=require('../src/db'),{createApp}=require('../src/app');
const {hashPassword,encrypt,newMfaSecret,totp}=require('../src/security');
async function main(){
 const connection=process.env.TEST_DATABASE_URL;if(!connection||!new URL(connection).pathname.endsWith('_test'))throw Error('Use a dedicated _test database.');
 const config=loadConfig({DATABASE_URL:connection,DB_SSL:'false',SESSION_SECRET:crypto.randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex')});
 const db=createDatabase(config);let server,store;const evidence=[];
 try{
  await db.migrate.latest();await db.raw('TRUNCATE staff_users, contacts, field_entries, audit_events, sessions, request_limits RESTART IDENTITY CASCADE');await require('../db/seed').seed(db);
  const runtime=createApp({config,db,external:require('../src/external').createExternal({fetch:async()=>{throw Error('offline fixture');}})});store=runtime.sessionStore;
  server=await new Promise(resolve=>{const s=runtime.app.listen(0,'127.0.0.1',()=>resolve(s));});const origin='http://127.0.0.1:'+server.address().port;
  await fs.mkdir(path.join(__dirname,'../artifacts/selected-review'),{recursive:true});
  for(const [name,engine,options]of [['desktop',chromium,{viewport:{width:1366,height:900}}],['iphone',webkit,devices['iPhone 13']]]){
   const secret=newMfaSecret(),password=crypto.randomBytes(24).toString('hex'),user={id:crypto.randomUUID(),email:name+'-selected@example.test',display_name:'Synthetic '+name+' owner',role:'admin'};
   await db('staff_users').insert({...user,password_hash:await hashPassword(password),mfa_secret:encrypt(secret,config.encryptionKey)});
   const lead={id:crypto.randomUUID(),display_name:name+' Alpha supporter',email:name+'-alpha@example.test',country:'Solomon Islands',type:'donor',owner_id:user.id,status:'New'};
   const other={...lead,id:crypto.randomUUID(),display_name:name+' Beta university',email:name+'-beta@example.test',type:'university'};await db('contacts').insert([lead,other]);await db('donations').insert({id:crypto.randomUUID(),stripe_session_id:'cs_test_'+crypto.randomBytes(8).toString('hex'),contact_id:lead.id,amount_cents:5000,frequency:'once',livemode:false});
   const browser=await engine.launch(),context=await browser.newContext({...options,baseURL:origin}),page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   try{
    await page.goto('/contact');assert.equal(await page.locator('.inquiry-optional').getAttribute('open'),null);await page.getByLabel('I am a…').selectOption('university');assert.equal(await page.getByLabel('University and program').isVisible(),true);await page.locator('.inquiry-optional > summary').click();assert.equal(await page.getByLabel('Phone (optional)').isVisible(),true);
    await page.goto('/login');await page.getByLabel('Email',{exact:true}).fill(user.email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Continue'}).click();await page.getByLabel('Authenticator code').fill(totp(user.email,secret).generate());await page.getByRole('button',{name:'Verify & sign in'}).click();await page.waitForURL('**/admin');
    await page.goto('/admin/contacts?view=board&owner=me');const card=page.locator('.crm-card[data-contact-id="'+lead.id+'"]'),expansion=card.locator('.crm-card-expansion');await card.waitFor();assert.equal(await expansion.getAttribute('open'),null);assert.equal(await card.getByRole('link',{name:lead.email,exact:true}).isVisible(),false);assert.equal(await card.getByText(user.display_name,{exact:true}).isVisible(),true);await expansion.locator(':scope > summary').focus();await page.keyboard.press('Enter');assert.equal(await card.getByRole('link',{name:lead.email,exact:true}).isVisible(),true);await expansion.locator(':scope > summary').press('Enter');
    // Search must wait for Apply, and both lead and gift results must change together.
    const original=await page.locator('#crm-total').textContent();await page.getByRole('searchbox').fill('Beta');await page.waitForTimeout(450);assert.equal(await page.locator('#crm-total').textContent(),original);assert.equal(new URL(page.url()).searchParams.has('q'),false);
    await page.getByRole('button',{name:'Apply filters',exact:true}).click();await page.waitForURL(u=>u.searchParams.get('q')==='Beta');assert.equal(await page.locator('#crm-total').textContent(),'1');assert.match(await page.locator('#crm-giving > details > summary').textContent(),/0 matching transactions/);
    await page.getByLabel('Table',{exact:true}).check();await page.waitForURL(u=>u.searchParams.get('view')==='list');assert.equal(await page.locator('.crm-table tbody tr').count(),1);assert.match(await page.locator('#crm-giving > details > summary').textContent(),/0 matching transactions/);
    await page.goBack();await page.waitForURL(u=>u.searchParams.get('view')==='board');await page.locator('#crm-board-region').waitFor();
    await page.goto('/admin/content');await page.getByRole('button',{name:'Turn Edit Text on',exact:true}).waitFor();assert.ok(await page.locator('.content-table tbody tr').count()<=25);await page.getByLabel('Page',{exact:true}).selectOption('/');await page.getByRole('button',{name:'Apply filters',exact:true}).click();await page.waitForURL(u=>u.searchParams.get('site_page')==='/');
    const frames=[];for(const route of ['/admin/content','/admin/pitches','/admin/review']){await page.goto(route);const frame=page.locator('.work-table-scroll');await frame.waitFor();frames.push(await frame.evaluate(el=>({maxHeight:getComputedStyle(el).maxHeight,overflow:getComputedStyle(el).overflowY})));assert.notEqual(frames.at(-1).maxHeight,'none');assert.equal(frames.at(-1).overflow,'auto');}
    await page.goto('/admin/contacts?view=board&owner=me');await page.screenshot({path:'artifacts/selected-review/'+name+'-compact-board.png',fullPage:true});await page.locator('.crm-card[data-contact-id="'+lead.id+'"] h3 a').click();await page.waitForURL('**/admin/contacts/'+lead.id);assert.deepEqual(errors,[]);evidence.push({profile:name,passed:['MFA','optional inquiry fields','compact card and keyboard expansion','explicit Apply','lead and donation results together','board/table and Back','content pagination/page filter','bounded scroll tables','card detail navigation']});
   }finally{await context.close();await browser.close();}
  }
 }finally{await fs.writeFile(path.join(__dirname,'../artifacts/selected-review/results.json'),JSON.stringify(evidence,null,2));if(server)await new Promise(resolve=>server.close(resolve));await store?.close();await db.destroy();}
 console.log(JSON.stringify(evidence));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
