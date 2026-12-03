const { randomUUID,createHash }=require('node:crypto');
const access=require('./access');
const { audit }=require('./security');
const v=require('./validation');
async function admin(tx,actor){const current=await access.current(tx,actor);if(current.role!=='admin')throw access.fail('Only admins manage roles.');}
const CORE_ROLES=['admin','manager','relationship-staff','field-worker'];
function grouped(definitions){return {core:CORE_ROLES.map(slug=>definitions.find(r=>r.slug===slug)).filter(Boolean),other:definitions.filter(r=>!CORE_ROLES.includes(r.slug))};}
async function list(db,deleted=false){return db('staff_roles').modify(q=>deleted?q.whereNotNull('deleted_at'):q.whereNull('deleted_at')).orderByRaw("CASE WHEN slug='admin' THEN 0 ELSE 1 END").orderBy('name');}
function fields(body){return {name:v.text(body.name,'role name',80),permissions:access.normalize(body.permissions)};}
async function review(db,slug,body){
  if(slug==='admin')throw access.fail('Admin always has full access and cannot be edited.');
  const row=slug?await db('staff_roles').where({slug}).whereNull('deleted_at').first():null;
  if(slug&&!row)throw access.fail('Role not found.',404);
  if(row&&row.version!==Number(body.version))throw access.fail('This role changed. Refresh and review again.',409);
  const values=fields(body);
  const affected=row?await db('staff_users').where({role:slug}).select('id','display_name','active','permission_override','version').orderBy('id'):[];
  const impact=createHash('sha256').update(JSON.stringify(affected.map(p=>[p.id,p.version]))).digest('hex');
  return {row,values,affected,impact};
}
async function save(db,actor,slug,body){
  if(body.confirm!=='yes')throw access.fail('Review and confirm the role change.',400);
  return db.transaction(async tx=>{
    await admin(tx,actor);const detail=await review(tx,slug,body);const id=slug||'custom-'+randomUUID();
    if(slug&&body.impact!==detail.impact)throw access.fail('The people using this role changed. Review the affected accounts again.',409);
    if(slug){await tx('staff_roles').where({slug}).update({name:detail.values.name,permissions:JSON.stringify(detail.values.permissions),version:detail.row.version+1,updated_by:actor.id,updated_at:tx.fn.now()});
      await tx('staff_users').where({role:slug}).update({auth_version:tx.raw('auth_version+1'),version:tx.raw('version+1')});
    }else await tx('staff_roles').insert({slug:id,name:detail.values.name,permissions:JSON.stringify(detail.values.permissions),updated_by:actor.id});
    await audit(tx,actor.id,slug?'staff.role_changed':'staff.role_created','staff_role',null,{role:id,affected:detail.affected.length});return id;
  });
}
async function deletionReview(db,slug,body={}){
  if(slug==='admin')throw access.fail('Admin always has full access and cannot be deleted.');
  const row=await db('staff_roles').where({slug}).whereNull('deleted_at').first();
  if(!row)throw access.fail('Role not found.',404);
  if(body.version!==undefined&&Number(body.version)!==row.version)throw access.fail('This role changed. Review deletion again.',409);
  const affected=await db('staff_users').where({role:slug}).select('id','display_name','active','permission_override','version').orderBy('id');
  const invitations=await db('staff_invitations').where({role:slug}).whereNull('accepted_at').whereNull('revoked_at').select('id','version').orderBy('id');
  const replacements=(await list(db)).filter(r=>r.slug!==slug&&r.slug!=='admin');
  const replacement=body.replacement?replacements.find(r=>r.slug===body.replacement):null;
  if(((affected.length&&body.review==='yes')||body.replacement)&&!replacement)throw access.fail('Choose an available replacement role.',400);
  const impact=createHash('sha256').update(JSON.stringify({role:row.version,people:affected.map(p=>[p.id,p.version]),invitations,replacement:replacement?[replacement.slug,replacement.version]:null})).digest('hex');
  return {row,affected,invitations,replacements,replacement,impact};
}
async function remove(db,actor,slug,body){
  return db.transaction(async tx=>{
    await admin(tx,actor);
    const detail=await deletionReview(tx,slug,{...body,review:'yes'});
    if(body.confirm!=='yes'||body.confirm_name!==detail.row.name)throw access.fail('Type the role name and confirm deletion.',400);
    if(body.impact!==detail.impact)throw access.fail('The role, replacement or affected accounts changed. Review deletion again.',409);
    if(detail.affected.length)await tx('staff_users').where({role:slug}).update({role:detail.replacement.slug,version:tx.raw('version+1'),auth_version:tx.raw('auth_version+1')});
    await tx('staff_invitations').where({role:slug}).whereNull('accepted_at').whereNull('revoked_at').update({revoked_at:tx.fn.now(),revoked_by:actor.id,version:tx.raw('version+1')});
    await tx('staff_roles').where({slug}).update({deleted_at:tx.fn.now(),deleted_by:actor.id,updated_by:actor.id,updated_at:tx.fn.now(),version:detail.row.version+1});
    await audit(tx,actor.id,'staff.role_deleted','staff_role',null,{role:slug,replacement:detail.replacement?.slug||null,affected:detail.affected.length,revoked_invitations:detail.invitations.length});
  });
}
async function restore(db,actor,slug,body){
  return db.transaction(async tx=>{
    await admin(tx,actor);
    const row=await tx('staff_roles').where({slug}).whereNotNull('deleted_at').first();
    if(!row)throw access.fail('Deleted role not found.',404);
    if(Number(body.version)!==row.version)throw access.fail('This role changed. Refresh and try again.',409);
    await tx('staff_roles').where({slug}).update({deleted_at:null,deleted_by:null,version:row.version+1,updated_by:actor.id,updated_at:tx.fn.now()});
    await audit(tx,actor.id,'staff.role_restored','staff_role',null,{role:slug});
  });
}
module.exports={CORE_ROLES,grouped,list,review,save,deletionReview,remove,restore};
