const access=require('./access');
const crm=require('./crm');
const { audit }=require('./security');
const v=require('./validation');
async function eligibleStaff(db,permission='crm.contact'){
  const rows=await db('staff_users as u').join('staff_roles as r','r.slug','u.role').where('u.active',true).whereNull('r.deleted_at').select('u.id','u.display_name','u.role','u.permission_override','r.permissions');
  return rows.filter(p=>access.can({...p,permissions:p.permission_override||p.permissions},permission)).map(({id,display_name})=>({id,display_name})).sort((a,b)=>a.display_name.localeCompare(b.display_name));
}
async function share(db,actor,id,body){
  return db.transaction(async tx=>{
    const user=await access.current(tx,actor);if(!access.can(user,'crm.assign'))throw access.fail('Only a CRM manager or admin can share leads.');
    const contact=await tx('contacts').where({id:v.uuid(id)}).forUpdate().first();if(!contact)throw access.fail('Contact not found.',404);
    if(contact.version!==Number(body.version))throw access.fail('The lead changed. Refresh before sharing.',409);
    const staffId=v.uuid(body.staff_id),grant=v.choice(body.access,['view','edit','remove'],'access');
    if(grant==='remove')await tx('contact_access').where({contact_id:id,staff_id:staffId}).delete();
    else{
      const person=await tx('staff_users').where({id:staffId,active:true}).first();const effective=person&&await access.load(tx,person);
      if(!effective||!access.can(effective,'crm.view')||(grant==='edit'&&!access.can(effective,'crm.edit')&&!access.can(effective,'crm.contact')))throw access.fail('Choose an active staff member with suitable CRM permissions.',400);
      await tx('contact_access').insert({contact_id:id,staff_id:staffId,access:grant,granted_by:actor.id}).onConflict(['contact_id','staff_id']).merge({access:grant,granted_by:actor.id,updated_at:tx.fn.now()});
    }
    await tx('contacts').where({id}).update({version:tx.raw('version+1'),updated_at:tx.fn.now()});
    await audit(tx,actor.id,'crm.sharing_changed','contact',id,{staff_id:staffId,access:grant});
  });
}
function donorQuery(db,user,query){
  const filters=crm.filtersFrom({...query,type:'',status:'',pillar:'',owner:'',archive:'active'});
  return crm.filtered(db,filters,user).where(function(){this.whereIn('c.type',['donor','funder']).orWhere('c.status','Partner/Donor').orWhereExists(db('donations as d').select(db.raw('1')).whereRaw('d.contact_id=c.id'));});
}
async function donors(db,user,query){
  const page=crm.pageFrom(query.page);const base=()=>donorQuery(db,user,query).modify(q=>{if(query.repeat==='yes')q.whereRaw('(SELECT count(*) FROM donations d WHERE d.contact_id=c.id AND d.livemode=true)>=2');});
  const count=await base().count('* as total').first();
  const contacts=await base().leftJoin('staff_users as u','u.id','c.owner_id').select('c.*','u.display_name as owner_name')
    .select(db.raw('(SELECT count(*)::int FROM donations d WHERE d.contact_id=c.id AND d.livemode=true) AS gift_count'))
    .select(db.raw('(SELECT max(received_at) FROM donations d WHERE d.contact_id=c.id AND d.livemode=true) AS last_gift_at'))
    .orderBy('c.updated_at','desc').orderBy('c.id').limit(50).offset((page-1)*50);
  return {contacts,total:Number(count.total),page,hasMore:page*50<Number(count.total),q:query.q||'',repeat:query.repeat==='yes'};
}
function donationQuery(db,user){
  const q=db('donations as d');
  if(!access.can(user,'crm.all'))q.whereIn('d.contact_id',access.scopeContacts(db('contacts as c').select('c.id'),db,user));
  return q;
}
module.exports={eligibleStaff,share,donors,donationQuery};
