const access=require('../access');
const relationships=require('../relationships');
function mountRelationships(app,{db}){
  app.post('/admin/contacts/:id/sharing',access.requirePermission('crm.assign'),async(req,res)=>{await relationships.share(db,req.user,req.params.id,req.body);res.redirect(303,'/admin/contacts/'+req.params.id);});
  app.get('/admin/donors',access.requirePermission('donors.view'),async(req,res)=>res.render('admin/donors',{title:'Donors & partners',...await relationships.donors(db,req.user,req.query)}));
  app.get('/admin/team-chat',access.requirePermission('crm.contact'),async(req,res)=>{
    const settings=await db('communication_settings').select('slack_join_url','slack_channel_url','workspace_label','channel_label').where({id:1}).first();
    res.set('Referrer-Policy','no-referrer').render('admin/team-chat',{title:'Lead team Slack',settings});
  });
}
module.exports={mountRelationships};
