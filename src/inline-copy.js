// Text is bound to an allowlisted publishing field, never to a DOM selector or a record value.
const { SECTIONS } = require('./site-sections');
const access = require('./access');
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const words = new Map(), paths = new Map();
for(const section of Object.values(SECTIONS)) for(const field of section.fields){
 const binding={target:'page:'+section.key,field:field.name,section,definition:field};
 if(field.copyKey)words.set(field.copyKey,binding);
 if(field.path)paths.set('content.'+field.path.join('.'),binding);
}
function resolve(target, field, user){
 const key=typeof target==='string'&&target.startsWith('page:')?target.slice(5):'';
 const section=SECTIONS[key],definition=section?.fields.find(f=>f.name===field);
 if(!section||!definition)throw Object.assign(Error('Choose editable interface wording.'),{status:404});
 if(section.adminOnly&&user?.role!=='admin')throw access.fail('Only Admin can change staff-interface wording.');
 return {section,definition,key};
}
function render(locals,binding,value){
 const text=escape(value);
 if(!binding||!locals.editMode||locals.embed||binding.section.adminOnly&&locals.user?.role!=='admin')return text;
 return `<span class="inline-copy" data-inline-target="${escape(binding.target)}" data-inline-field="${escape(binding.field)}" tabindex="0">${text}</span>`;
}
function install(locals){
 locals.ui=(key,text)=>render(locals,words.get(key),locals.t(key,text));
 locals.inlineField=(target,field,value)=>{
  const section=SECTIONS[String(target).slice(5)],definition=section?.fields.find(f=>f.name===field);
  return render(locals,definition?{target,field,section,definition}:null,value);
 };
 locals.inlineValue=(expression,value)=>render(locals,paths.get(expression.replace(/\[(\d+)\]/g,'.$1')),value);
 const nav={ '/admin':'overview','/admin/contacts':'relationships','/admin/review':'review','/field/':'field','/admin/pitches':'pitches','/admin/content':'content','/admin/team':'team','/admin/help':'help','/admin/guide':'help','/admin/settings':'settings' };
 locals.navWord=group=>locals.ui('workspace.'+nav[group.href],group.label);
}
module.exports={install,resolve,escape};
