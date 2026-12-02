const access=require('../access');
const relationships=require('../relationships');
const pages=require('../admin-pages');
function mountRelationships(app,{db}){
  app.post('/admin/contacts/:id/sharing',access.requirePermission('crm.assign'),async(req,res)=>{await relationships.share(db,req.user,req.params.id,req.body);res.redirect(303,'/admin/contacts/'+req.params.id);});
  app.get('/admin/donors',access.requirePermission('donors.view'),async(req,res)=>res.render('admin/contacts',await pages.donorPage(db,req.user,{...req.query,relationship:req.query.repeat==='yes'?'repeat':'supporters'})));
  app.get('/admin/team-chat',access.requirePermission('crm.contact'),async(req,res)=>res.set('Referrer-Policy','no-referrer').render('admin/team',await pages.teamPage(db,req.user)));
}
module.exports={mountRelationships};
