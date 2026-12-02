// Focused browser walkthrough of role preview and permission forms on desktop/iPhone WebKit.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises');
const {chromium,webkit,devices}=require('playwright');
const {loadConfig}=require('../src/config'),{createDatabase}=require('../src/db'),{createApp}=require('../src/app');
const {hashPassword,encrypt,newMfaSecret,totp}=require('../src/security');
const url=process.env.TEST_DATABASE_URL;if(!url||!new URL(url).pathname.endsWith('_test'))throw Error('Use a dedicated _test database.');
(async()=>{let db,store,server;try{
 const config=loadConfig({DATABASE_URL:url,DB_SSL:'false',SESSION_SECRET:crypto.randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex')});db=createDatabase(config);await db.migrate.latest();const runtime=createApp({config,db,external:{rate:async()=>null,weather:async()=>null}});store=runtime.sessionStore;
 server=await new Promise(r=>{const s=runtime.app.listen(0,'127.0.0.1',()=>r(s));});const origin='http://127.0.0.1:'+server.address().port;await fs.mkdir('artifacts/access-qa',{recursive:true});
 for(const [name,engine,options]of [['desktop',chromium,{viewport:{width:1366,height:900}}],['iphone',webkit,devices['iPhone 13']]]){
  const secret=newMfaSecret(),password=crypto.randomBytes(20).toString('hex'),email=crypto.randomUUID()+'@example.test';await db('staff_users').insert({id:crypto.randomUUID(),display_name:'Synthetic role admin',email,role:'admin',password_hash:await hashPassword(password),mfa_secret:encrypt(secret,config.encryptionKey)});
  const browser=await engine.launch();try{const context=await browser.newContext({...options,baseURL:origin}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto('/login');await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Continue',exact:false}).click();await page.getByLabel('Authenticator code').fill(totp(email,secret).generate());await page.getByRole('button',{name:'Verify & sign in',exact:false}).click();
   await page.getByRole('link',{name:'Roles & access',exact:true}).click();await page.getByRole('button',{name:'Preview as Field worker',exact:true}).click();await page.getByRole('button',{name:'Exit role preview',exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:'Lead team Slack',exact:true}).count(),0);assert.equal(await page.getByRole('link',{name:'CRM',exact:true}).count(),0);
   await page.getByRole('button',{name:'Exit role preview',exact:true}).click();await page.getByRole('link',{name:'Create reusable role',exact:true}).click();await page.getByLabel('Role name',{exact:true}).fill('Synthetic permission review');await page.getByLabel('CRM · contact leads / message drafts / Slack guidance',{exact:true}).check();await page.getByRole('button',{name:'Review permissions and affected people',exact:true}).click();await page.getByRole('heading',{name:'Confirm role permissions',exact:true}).waitFor();assert.match(await page.locator('main').innerText(),/CRM · view permitted leads/);await page.screenshot({path:'artifacts/access-qa/'+name+'-role-review.png',fullPage:true});
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(overflow,false,name+' horizontal overflow');assert.deepEqual(errors,[]);console.log(name+' role preview + permission review: passed');await context.close();
  }finally{await browser.close();}
 }
}finally{await new Promise(r=>server?server.close(r):r());await store?.close();await db?.destroy();}})().catch(e=>{console.error(e);process.exitCode=1;});
