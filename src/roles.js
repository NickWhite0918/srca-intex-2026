const { randomUUID,createHash }=require('node:crypto');
const access=require('./access');
const { audit }=require('./security');
const v=require('./validation');
async function admin(tx,actor){const current=await access.current(tx,actor);if(current.role!=='admin')throw access.fail('Only admins manage roles.');}
async function list(db){return db('staff_roles').orderByRaw("CASE WHEN slug='admin' THEN 0 ELSE 1 END").orderBy('name');}
function fields(body){return {name:v.text(body.name,'role name',80),permissions:access.normalize(body.permissions)};}
async function review(db,slug,body){
  if(slug==='admin')throw access.fail('Admin always has full access and cannot be edited.');
  const row=slug?await db('staff_roles').where({slug}).first():null;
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
module.exports={list,review,save};
