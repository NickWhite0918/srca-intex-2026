const {test}=require('node:test'),assert=require('node:assert/strict');
const {transform}=require('../scripts/mark-inline-copy'),copy=require('../src/inline-copy');
test('literal wording registration excludes attributes, scripts, inputs and dynamic records',()=>{
 const source='<h1>Team &amp; access</h1><button>Invite staff</button><input value="Private"><textarea>Stored message</textarea><select><option>New</option></select><script>const x="Private";</script><p><%= person.email %></p>';
 const output=transform(source,'ui-admin-test');assert.match(output,/ui\('ui-admin-test/);assert.match(output,/"Team & access"/);
 for(const exact of ['<input value="Private">','<textarea>Stored message</textarea>','<option>New</option>','<script>const x="Private";</script>','<%= person.email %>'])assert.ok(output.includes(exact));
 assert.equal(transform(output,'ui-admin-test'),output);
});
test('inline helpers escape text, bind only registered fields and preserve read-only views',()=>{
 const locals={t:(key,text)=>text,editMode:true,embed:false,user:{role:'admin'}};copy.install(locals);
 assert.match(locals.inlineField('page:home-hero','heading','<img src=x>'),/&lt;img src=x&gt;/);
 assert.doesNotMatch(locals.inlineValue('person.email','private@example.test'),/data-inline/);
 assert.throws(()=>copy.resolve('contact:any','email',locals.user),e=>e.status===404);
 locals.editMode=false;assert.equal(locals.inlineField('page:home-hero','heading','Hello'),'Hello');
});
