const publishing=require('../publishing'),access=require('../access'),{resolve}=require('../inline-copy');
const editors=access.requirePermission('content.edit');
async function snapshot(db,user,target,field){
 const {section,definition,key}=resolve(target,field,user);
 const item=await db('content_items').where({kind:'page',key}).first();
 const record=item?await publishing.getContent(db,item.id,user):null;
 const defaults=Object.fromEntries(section.fields.map(f=>[f.name,f.default]));
 return {target,field,label:definition.label,max:definition.max,multiline:!!definition.long,value:record?.latest?.fields[field]??definition.default,
  version:item?.version||1,itemId:item?.id||null,draft:!!record?.latest&&record.latest.id!==item?.published_revision_id,
  reviewUrl:item?'/admin/content/'+item.id:'/admin/content/page/'+key+'/edit',
  shared:section.key.startsWith('copy-')||!!definition.path,
  fields:section.fields.map(f=>({field:f.name,values:[record?.published?.fields[f.name]??defaults[f.name],record?.latest?.fields[f.name]??defaults[f.name]]})),
 };
}
function mountInlineCopy(app,{db}){
 app.get('/api/content/inline',editors,async(req,res)=>res.json(await snapshot(db,req.user,req.query.target,req.query.field)));
 // Discovery is limited to existing public content sections. No CRM, donation or staff data is returned.
 app.get('/api/content/inline-section',editors,async(req,res)=>{
  const target=req.query.target,key=typeof target==='string'?target.slice(5):'',section=publishing.PAGE_SECTIONS[key];
  if(!target?.startsWith('page:')||!section||section.adminOnly)throw Object.assign(Error('Choose a public text section.'),{status:404});
  const first=section.fields[0];res.json(await snapshot(db,req.user,target,first.name));
 });
 app.post('/api/content/inline',editors,async(req,res)=>{
  const {target,field,value,version,publish}=req.body;
  const {key}=resolve(target,field,req.user);
  if(publish!==undefined&&publish!==false&&publish!==true)throw Object.assign(Error('Choose save draft or publish.'),{status:400});
  if(publish&&req.user.role!=='admin')throw access.fail('Only Admin can publish directly. Save a draft for review.');
  if(!Number.isSafeInteger(version)||version<1||typeof value!=='string')throw Object.assign(Error('Enter text and refresh the version before saving.'),{status:400});
  const item=await db('content_items').where({kind:'page',key}).first();
  const saved=await publishing.saveDraft(db,req.user,item?{itemId:item.id}:{kind:'page',key},{[field]:value,version});
  if(publish)await publishing.changeState(db,req.user,saved.itemId,{version:saved.version,number:saved.number},'publish_direct');
  const latest=await db('content_revisions').where({item_id:saved.itemId,number:saved.number}).first();
  res.json({value:latest.fields[field],status:publish?'published':'saved',previewId:latest.id,...await snapshot(db,req.user,target,field)});
 });
}
module.exports={mountInlineCopy,snapshot};
