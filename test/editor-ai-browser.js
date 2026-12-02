// Actual staff/MFA browser flows; provider responses are mocked, never billed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises');
const {chromium,webkit,devices}=require('playwright'),{loadConfig}=require('../src/config'),{createDatabase}=require('../src/db'),{createApp}=require('../src/app'),{seed}=require('../db/seed');
const {hashPassword,encrypt,newMfaSecret,totp}=require('../src/security');
const url=process.env.TEST_DATABASE_URL;if(!url||!new URL(url).pathname.endsWith('_test'))throw Error('Use an isolated _test database.');
(async()=>{let db,server,store;try{
 const config=loadConfig({DATABASE_URL:url,DB_SSL:'false',SESSION_SECRET:crypto.randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex')});db=createDatabase(config);await db.migrate.latest();await seed(db);
 const calls=[],runtime=createApp({config,db,external:{rate:async()=>null,weather:async()=>null},editorAi:{suggest:async input=>{calls.push(input);return {reply:'A shorter, friendly heading.',value:'Growing together.'};}}});store=runtime.sessionStore;server=await new Promise(r=>{const s=runtime.app.listen(0,'127.0.0.1',()=>r(s));});const origin='http://127.0.0.1:'+server.address().port;
 await fs.mkdir('artifacts/ai-qa',{recursive:true});
 for(const [name,engine,options] of [['desktop',chromium,{viewport:{width:1366,height:900}}],['iphone',webkit,devices['iPhone 13']]]){
  await db.raw('TRUNCATE content_items, content_revisions CASCADE');const password=crypto.randomBytes(24).toString('hex'),secret=newMfaSecret(),email=crypto.randomUUID()+'@example.test',id=crypto.randomUUID();
  await db('staff_users').insert({id,email,display_name:'Synthetic AI admin',role:'admin',password_hash:await hashPassword(password),mfa_secret:encrypt(secret,config.encryptionKey)});
  const browser=await engine.launch();try{
   const context=await browser.newContext({...options,baseURL:origin}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto('/login');await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Continue',exact:false}).click();await page.getByLabel('Authenticator code').fill(totp(email,secret).generate());await page.getByRole('button',{name:'Verify & sign in',exact:false}).click();
   await page.getByRole('button',{name:'Edit text: Off',exact:true}).click();await page.locator('.edit-mode-banner').waitFor();await page.goto('/');
   const heading=page.locator('h1 [data-inline-target]');await heading.focus();await heading.press('Enter');await page.locator('[contenteditable="plaintext-only"]').waitFor();
   await page.getByRole('button',{name:'Ask AI',exact:true}).click();await page.locator('[data-ai-key]').waitFor();
   await page.getByLabel('API key',{exact:true}).fill('sk-synthetic-browser-only-0123456789');await page.locator('[data-ai-consent]').check();await page.getByRole('button',{name:'Connect for this sign-in',exact:true}).click();await page.getByText('Connected. Your key will not be shown again.',{exact:true}).waitFor();
   assert.equal(await page.getByLabel('API key',{exact:true}).inputValue(),'');
   await page.locator('[data-code-panel] summary').first().click();await page.getByText(/Owner setup needed: install/).waitFor();assert.equal(await page.locator('[data-code-generate]').isDisabled(),true);
   await page.route('**/api/content/ai/code/status',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({configured:true,deploymentEnabled:true,proposals:[{number:12}]})}));
   await page.route('**/api/content/ai/code/proposals/12',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({number:12,title:'Synthetic CSS change',url:'https://github.com/NickWhite0918/srca-intex-2026/pull/12',head:'a'.repeat(40),merged:false,closed:false,check:{state:'success',ready:true},deploymentEnabled:true,files:[{path:'public/site.css',additions:1,deletions:1,patch:'-color: red;\n+color: blue;'}]})}));
   await page.locator('[data-code-refresh]').click();await page.getByRole('button',{name:'Review proposal #12',exact:true}).click();await page.getByText('Synthetic CSS change',{exact:true}).waitFor();
   await page.route('**/api/content/ai/code/proposals/12/deploy',route=>route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'Synthetic stale revision. Review again.'})}));
   await page.locator('[data-code-confirm]').fill('DEPLOY LIVE');await page.locator('[data-code-approve]').click();await page.getByText('Synthetic stale revision. Review again.',{exact:true}).waitFor();assert.equal(await page.locator('[data-code-review]').isVisible(),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await page.locator('[data-code-panel] > summary').click();
   await page.getByLabel('What would you like to change?').fill('Make this shorter');await page.locator('[data-ai-send]').click();await page.locator('[data-ai-proposal]').waitFor();assert.equal(await page.locator('[data-ai-after]').inputValue(),'Growing together.');
   assert.equal((await heading.innerText()).trim(),'Opportunity starts with people.');assert.equal(await db('content_revisions').count('* as n').first().then(r=>Number(r.n)),0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   await page.screenshot({path:'artifacts/ai-qa/'+name+'-proposal.png'});
   await page.locator('[data-ai-after]').fill('Reviewed suggestion '+name);await page.locator('[data-ai-apply]').click();await page.getByText('Draft saved. Use Draft & history to review or publish it.',{exact:true}).waitFor();
   await page.reload();assert.match(await page.locator('h1').innerText(),new RegExp('Reviewed suggestion '+name));
   const visitor=await browser.newContext({baseURL:origin}),publicPage=await visitor.newPage();await publicPage.goto('/');assert.doesNotMatch(await publicPage.locator('h1').innerText(),/Reviewed suggestion/);assert.equal(await publicPage.locator('[data-ai-toggle]').count(),0);await visitor.close();
   await heading.click();await page.locator('[contenteditable="plaintext-only"]').waitFor();await page.locator('[data-ai-toggle]').click();await page.locator('[data-ai-provider]').selectOption('claude');await page.locator('[data-ai-key]').fill('sk-synthetic-claude-only-0123456789');await page.locator('[data-ai-consent]').check();await page.getByRole('button',{name:'Connect for this sign-in',exact:true}).click();await page.getByText('Connected. Your key will not be shown again.',{exact:true}).waitFor();
   await page.route('**/api/content/ai/suggest',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic provider unavailable'})}));await page.locator('[data-ai-prompt]').fill('Keep this request');await page.locator('[data-ai-send]').click();await page.getByText('Synthetic provider unavailable',{exact:true}).waitFor();assert.equal(await page.locator('[data-ai-prompt]').inputValue(),'Keep this request');await page.unroute('**/api/content/ai/suggest');
   await page.locator('[data-ai-send]').click();await page.locator('[data-ai-proposal]').waitFor();await page.locator('[data-ai-settings] summary').click();await page.locator('[data-ai-disconnect]').click();await page.getByText(/Disconnected from this sign-in/).waitFor();await page.locator('[data-ai-prompt]').fill('Try after disconnect');await page.locator('[data-ai-send]').click();await page.getByText('Connect your own API account first.',{exact:true}).waitFor();
   await page.locator('[data-ai-provider]').selectOption('gemini');assert.equal(await page.locator('[data-ai-model]').inputValue(),'gemini-3.8-flash');await page.locator('[data-ai-close]').click();assert.equal(await page.locator('[data-ai-toggle]').getAttribute('aria-expanded'),'false');
   assert.deepEqual(errors,[]);await context.close();console.log(name+': AI account connection, safe preview, edited draft, public isolation, errors, provider switching and disconnect passed');
  }finally{await browser.close();}
 }
 assert.ok(calls.some(c=>c.provider==='openai'));assert.ok(calls.some(c=>c.provider==='claude'));
}finally{await new Promise(r=>server?server.close(r):r());await store?.close();await db?.destroy();}})().catch(e=>{console.error(e);process.exitCode=1;});
