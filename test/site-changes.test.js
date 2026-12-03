const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {allowedPath,applyChanges,createSiteChanges}=require('../src/site-changes');
const {createSiteGithub}=require('../src/site-github');
test('repository edits validate paths, exact snippets and immutable migrations',()=>{
 for(const path of ['src/app.js','views/page.ejs','public/site.css','db/schema.sql','db/migrations/202612030001_example.js'])assert.ok(allowedPath(path),path);
 for(const path of ['.env','.github/workflows/site-deploy.yml','infra/foundation.yaml','src/../server.js','public/uploads/private.json','docs/OPERATORS.md','scripts/deploy-approved-site.js'])assert.equal(allowedPath(path),false,path);
 const files=new Map([['src/example.js','alpha beta gamma']]),tree=new Map(files);
 assert.equal(applyChanges([{path:'src/example.js',operation:'replace',before:'beta',after:'BETA'}],files,tree).get('src/example.js'),'alpha BETA gamma');
 assert.throws(()=>applyChanges([{path:'src/example.js',operation:'replace',before:'missing',after:'x'}],files,tree),/match exactly once/);
 assert.throws(()=>applyChanges([{path:'src/example.js',operation:'create',before:'',after:'x'}],files,tree),/existing/);
 assert.throws(()=>applyChanges([{path:'db/migrations/202612030001_example.js',operation:'replace',before:'a',after:'b'}],new Map(),new Map([['db/migrations/202612030001_example.js',{}]])),/immutable/);
});
test('GitHub App tokens are narrowed to one repository and upstream errors do not expose credentials',async()=>{
 const {privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048}),calls=[];
 const config={githubAppId:'123',githubInstallationId:'456',githubAppPrivateKey:privateKey.export({type:'pkcs8',format:'pem'})};
 const github=createSiteGithub(config,{fetch:async(url,options)=>{calls.push({url,options});return calls.length===1?Response.json({token:'installation-secret'}):Response.json({message:'installation-secret'},{status:403});}});
 const gh=await github.client();assert.deepEqual(JSON.parse(calls[0].options.body).repositories,['srca-intex-2026']);
 await assert.rejects(gh('/pulls/1'),error=>!error.message.includes('installation-secret'));
 assert.ok(calls.every(c=>c.url.startsWith('https://api.github.com/')));assert.ok(calls.every(c=>c.options.redirect==='error'));
});
test('generation uses two bounded model calls, saves a proposal and rechecks access before writes',async()=>{
 const requests=[],writes=[],modelCalls=[],records=[];let authorized=0;
 const gh=async(path,options)=>{requests.push(path);if(options){writes.push({path,...options});if(path==='/pulls')return {number:12};return {sha:'d'.repeat(40)};}
  if(path==='/git/ref/heads/main')return {object:{sha:'a'.repeat(40)}};
  if(path.startsWith('/git/commits/'))return {tree:{sha:'b'.repeat(40)}};
  if(path.startsWith('/git/trees/'))return {tree:[{type:'blob',mode:'100644',path:'public/site.css',sha:'c'.repeat(40),size:12}]};
  if(path.startsWith('/git/blobs/'))return {content:Buffer.from('color: red;').toString('base64')};throw Error(path);
 };
 const engine=createSiteChanges({github:{configured:true,client:async()=>gh},editorAi:{structured:async input=>{modelCalls.push(input);return modelCalls.length===1?{summary:'Change color',files:['public/site.css']}:{summary:'Make the theme blue',changes:[{path:'public/site.css',operation:'replace',before:'red',after:'blue'}]};}}});
 const job=await engine.start({userId:'synthetic',provider:'openai',model:'gpt-5.4-mini',key:'personal-secret',prompt:'Use blue',authorize:async()=>{authorized++;},record:async data=>records.push(data)});
 for(let n=0;n<100&&(await engine.job(job.id,'synthetic')).state==='working';n++)await new Promise(r=>setTimeout(r,5));
 assert.equal((await engine.job(job.id,'synthetic')).state,'ready');assert.equal(modelCalls.length,2);assert.equal(authorized,3);assert.equal(records[0].pr,12);
 assert.ok(!JSON.stringify(modelCalls.map(c=>c.input)).includes('personal-secret'));assert.ok(!JSON.stringify(writes).includes('personal-secret'));
 await assert.rejects(()=>engine.job(job.id,'different-user'),/another sign-in/);
});
