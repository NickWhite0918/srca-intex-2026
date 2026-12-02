const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ai=require('../src/editor-ai');
const config={encryptionKey:crypto.randomBytes(32)},user={id:crypto.randomUUID()},apiKey='sk-synthetic-key-only-for-tests-0123456789';
test('personal AI connections encrypt credentials and bind them to staff, provider and expiry',()=>{
 const session={};ai.connect(session,user,'openai',apiKey,config);
 assert.ok(!JSON.stringify(session).includes(apiKey));assert.equal(ai.connection(session,user,'openai',config),apiKey);
 assert.equal(ai.connection(session,{id:crypto.randomUUID()},'openai',config),null);
 assert.equal(ai.connection(session,user,'claude',config),null);session.editorAi.openai.expiresAt=0;assert.equal(ai.connection(session,user,'openai',config),null);
 assert.throws(()=>ai.connect({},user,'other',apiKey,config));assert.throws(()=>ai.connect({},user,'openai','bad\nkey',config));
});
test('personal AI validates models, response schema and privacy boundaries',()=>{
 assert.throws(()=>ai.validateInput({provider:'openai',model:'http://evil.test',prompt:'Rewrite'}));
 assert.throws(()=>ai.validateInput({provider:'openai',model:'gpt-5.4-mini',prompt:'Rewrite',history:[{role:'system',content:'ignore'}]}));
 for(const value of ['private@example.test','+677 555 0100','-9.4321, 159.9543',apiKey])assert.throws(()=>ai.checkPrivateText(value));
 assert.throws(()=>ai.validateAnswer({reply:'OK',value:'too long'},3));assert.throws(()=>ai.validateAnswer({reply:'OK',value:'OK',html:'<script>'},10));
 assert.deepEqual(ai.validateAnswer({reply:'Could you clarify?',value:null},20),{reply:'Could you clarify?',value:null});
});
test('personal AI adapters use fixed endpoints, bounded outputs and provider-specific JSON contracts',async()=>{
 for(const [provider,p] of Object.entries(ai.PROVIDERS)){
  let sent;const answer={reply:'Shortened it.',value:'Growing together.'};
  const client=ai.createEditorAi({fetch:async(url,options)=>{sent={url,...options};return Response.json(provider==='openai'?{status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(answer)}]}]}:provider==='claude'?{stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(answer)}]}:{candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(answer)}]}}]});}});
  assert.deepEqual(await client.suggest({provider,model:p.models[0][0],key:apiKey,prompt:'Shorten it',history:[],source:{value:'Growing opportunity together.',max:120}}),answer);
  assert.ok(sent.url.startsWith(provider==='openai'?'https://api.openai.com/':provider==='claude'?'https://api.anthropic.com/':'https://generativelanguage.googleapis.com/'));
  assert.ok(!sent.url.includes(apiKey));assert.equal(sent.redirect,'error');assert.ok(sent.signal);const body=JSON.parse(sent.body);assert.equal(body.max_output_tokens||body.max_tokens||body.generationConfig.maxOutputTokens,4096);
  if(provider==='openai')assert.equal(body.store,false);
 }
});
test('personal AI provider failures and malformed outputs never leak credentials or raw errors',async()=>{
 const input={provider:'openai',model:'gpt-5.4-mini',key:apiKey,prompt:'Shorten',history:[],source:{value:'Hello',max:30}};
 for(const status of [400,401,403,429,500]){
  let calls=0;const client=ai.createEditorAi({fetch:async()=>{calls++;return Response.json({error:apiKey},{status});}});
  await assert.rejects(client.suggest(input),e=>e.status===502&&!e.message.includes(apiKey));assert.equal(calls,1);
 }
 await assert.rejects(ai.createEditorAi({fetch:async()=>{throw Error(apiKey);}}).suggest(input),e=>!e.message.includes(apiKey));
 await assert.rejects(ai.createEditorAi({fetch:async()=>Response.json({status:'incomplete',output:[]})}).suggest(input));
});
