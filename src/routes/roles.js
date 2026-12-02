const { requireRole }=require('../security');
const roles=require('../roles');
const access=require('../access');
function mountRoles(app,{db}){
  const admin=requireRole('admin');
  const form=async(req,res,row=null)=>res.render('admin/role-form',{title:row?'Edit role':'Create role',row,catalog:access.CATALOG});
  app.get('/admin/roles',admin,async(req,res)=>res.render('admin/roles',{title:'Roles & access',roles:await roles.list(db),catalog:access.CATALOG}));
  app.get('/admin/roles/new',admin,(req,res)=>form(req,res));
  app.get('/admin/roles/:slug/edit',admin,async(req,res)=>{if(req.params.slug==='admin')throw access.fail('Admin always has full access and cannot be edited.');const row=await db('staff_roles').where({slug:req.params.slug}).first();if(!row)throw access.fail('Role not found.',404);return form(req,res,row);});
  app.post('/admin/roles/review',admin,async(req,res)=>res.render('admin/role-confirm',{title:'Review role access',...await roles.review(db,req.body.slug||null,req.body),catalog:access.CATALOG}));
  app.post('/admin/roles/save',admin,async(req,res)=>{await roles.save(db,req.user,req.body.slug||null,req.body);res.redirect(303,'/admin/roles');});
  app.post('/admin/roles/preview',admin,async(req,res)=>{const row=await db('staff_roles').where({slug:req.body.role}).first();if(!row)throw access.fail('Choose a role.',400);req.session.rolePreview=row.slug;res.redirect(303,'/admin');});
  // Always available to the real admin, even while previewing a role with no page access.
  app.post('/admin/roles/preview/stop',async(req,res)=>{if(req.realUser?.role!=='admin')throw access.fail('Admin access required.');delete req.session.rolePreview;res.redirect(303,'/admin/roles');});
}
module.exports={mountRoles};
