const { requireRole, rateLimit } = require('../security');
const communications = require('../communications');
const pages=require('../admin-pages');
const admin = requireRole('admin');
const { communicationSection } = require('../admin-navigation');
function mountCommunications(app, { db, config }) {
  const render = async (res, extra = {}, status = 200) => {
    const donor=res.locals.adminQuery?.section==='templates';
    const page = await (donor ? pages.donorPage(db,res.locals.user) : pages.guidePage(db,res.locals.user));
    if (!donor && res.locals.user.role === 'admin') page.readiness = await require('../readiness').page(db, res.locals.user, config);
    res.set('Referrer-Policy','no-referrer').status(status).render(donor?'admin/contacts':'admin/settings',{...page,title:donor?page.title:'Settings',...extra});
  };
  const action = (operation, notice) => async (req, res) => {
    const section = req.path.endsWith('/settings') ? 'settings' : req.path.includes('/notifications/') ? 'delivery' : 'templates';
    res.locals.adminQuery = { section };
    try { await operation(req); await render(res, { notice }); }
    catch (error) { if (![400, 409].includes(error.status)) throw error; await render(res, { error: error.message }, error.status); }
  };
  app.post('/admin/customer-messages/settings',admin,rateLimit(db,config,'customer-message-settings',20),async(req,res)=>{
    res.set('Referrer-Policy','no-referrer');
    try{await require('../customer-messages').saveSettings(db,req.user,req.body,config);res.redirect(303,'/admin/contacts#automatic-messages');}
    catch(error){if(![400,409].includes(error.status))throw error;res.status(error.status).render('admin/contacts',{...await pages.donorPage(db,req.user),error:error.message,autoMessagesOpen:true});}
  });
  app.get('/admin/communications', admin, (req,res)=>{res.locals.adminQuery={section:communicationSection(req.query.section)};return render(res);});
  app.post('/admin/communications/settings', admin, rateLimit(db, config, 'communication-settings', 30), action(req => communications.saveSettings(db, req.user, req.body, config), 'Settings saved. New alerts follow these settings; customer messages remain drafts.'));
  app.post('/admin/communications/templates/:type', admin, action(req => communications.saveTemplate(db, req.user, req.params.type, req.body), 'Template saved. New drafts use this wording.'));
  app.post('/admin/communications/notifications/:id/retry', admin, action(req => communications.retry(db, req.user, req.params.id), 'Alert queued for another delivery attempt.'));
}
module.exports = { mountCommunications };
