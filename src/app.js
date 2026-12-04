const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const helmet = require('helmet');
const session = require('express-session');
const { Pool } = require('pg');
const PgStore = require('connect-pg-simple')(session);
const { safeEqual } = require('./security');
const access = require('./access');
const fieldDevices = require('./field-devices');
const { navigation } = require('./admin-navigation');
const { mountRelationships }=require('./routes/relationships');
const { mountRoles } = require('./routes/roles');
const { mountDonorUpdates } = require('./routes/donor-updates');
const { mountProjects } = require('./routes/projects');
const { mountUniversity } = require('./routes/university');
const { mountReplyDrafts } = require('./routes/reply-drafts');
const { mountAuth } = require('./routes/auth');
const { mountStaff } = require('./routes/staff');
const { mountCommunications } = require('./routes/communications');
const { mountPublic } = require('./routes/public');
const { mountAdmin } = require('./routes/admin');
const { mountDatabaseRecovery } = require('./routes/database-recovery');
const { createRecovery, createLiveRecovery } = require('./database-recovery');
const { createEmergencyRecovery } = require('./emergency-recovery');
const { mountField } = require('./routes/field');
const { createStorage } = require('./storage');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { compressAssets, compressResponses } = require('./compression');
const inlineCopy = require('./inline-copy');
const publishing = require('./publishing');
const { mountInlineCopy } = require('./routes/inline-copy');
const { mountEditorAi } = require('./routes/editor-ai');
const { createEditorAi, EditorAiError } = require('./editor-ai');
const { mountSiteChanges } = require('./routes/site-changes');

// Cache-busting: page links to CSS and scripts carry a short hash of the file's contents (site.css?v=3f2a91c0),
// so a browser fetches the new file as soon as a deploy changes it instead of reusing an old cached copy.
const assetDirectory = path.join(__dirname, '../public');
const assetVersions = new Map();
// Public pages carry the stylesheet inline: on slow mobile networks a separate stylesheet costs a whole extra
// round trip (about 2 s on slow 3G) before any text can appear. Compressed, it adds about 19 KB per page.
const inlineCache = new Map();
function inlineAsset(file, production) {
  if (!production || !inlineCache.has(file)) {
    let text = '';
    try { text = fs.readFileSync(path.join(assetDirectory, file), 'utf8').replace(/<\/style/gi, '<\\/style'); } catch { /* missing file: nothing inline */ }
    inlineCache.set(file, text);
  }
  return inlineCache.get(file);
}
function assetUrl(file, production) {
  if (!production || !assetVersions.has(file)) {
    let version = '';
    try { version = createHash('sha256').update(fs.readFileSync(path.join(assetDirectory, file))).digest('hex').slice(0, 10); } catch { /* missing file: plain link */ }
    assetVersions.set(file, version);
  }
  const version = assetVersions.get(file);
  return version ? `/assets/${file}?v=${version}` : `/assets/${file}`;
}
const { createExternal } = require('./external');
const { createStripe, recordDonation } = require('./donations');

function createApp({ config, db, editorAi = createEditorAi(), siteGithub, emergency = createEmergencyRecovery(config), recovery = createRecovery(config), liveRecovery = createLiveRecovery(config, siteGithub), external = createExternal({ log: entry => console.error(JSON.stringify(entry)) }), stripe = createStripe({ secretKey: config.stripeSecretKey, webhookSecret: config.stripeWebhookSecret }) }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '../views'));
  app.use((req, res, next) => {
    res.locals.can = () => false; res.locals.rolePreview = null; res.locals.user = null; res.locals.csrf = ''; res.locals.path = req.path; res.locals.edit = () => ''; res.locals.editMode = false; res.locals.t = (key, text) => text;
    res.locals.adminNavigation = navigation; res.locals.adminQuery = req.query;
    res.locals.asset = file => assetUrl(file, config.production);
    inlineCopy.install(res.locals);
    res.locals.inlineAsset = file => inlineAsset(file, config.production);
    res.locals.formatDate = value => value ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'Pacific/Guadalcanal' }).format(new Date(value)) : 'Not yet published';
    // Sentence-case labels for stored slugs (field entry types, support types) so pages never show raw values like "people_served".
    // CRM stage meanings (src/crm.js) for board columns and every stage menu.
    res.locals.stageHelp = require('./crm').STAGE_HELP; res.locals.stageOption = status => require('./crm').STAGE_OPTION[status] || status;
    res.locals.slugLabel = value => { const text = String(value || '').replace(/[_-]+/g, ' ').trim(); return text ? text[0].toUpperCase() + text.slice(1) : ''; };
    next();
  });
  app.use(helmet({ contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'data:'], 'frame-src': ["'self'", 'https://www.openstreetmap.org'], 'form-action': ["'self'", 'https://checkout.stripe.com'], 'upgrade-insecure-requests': config.production ? [] : null } } }));
  app.get('/healthz', (req, res) => res.json({ status: 'ok' }));
  app.get('/readyz', async (req, res) => {
    if (config.databaseRecoveryMaintenance) return res.json({ status: 'maintenance' });
    try { await db.raw('SELECT 1'); res.json({ status: 'ready' }); }
    catch { res.status(503).json({ status: 'unavailable' }); }
  });
  if (config.production) app.use((req, res, next) => req.secure ? next() : res.redirect(308, `${config.origin}${req.originalUrl}`));
  if (config.databaseRecoveryMaintenance) app.use((req, res, next) => {
    // Freeze public writes, webhooks and staff requests before sessions or route handlers touch PostgreSQL.
    if (req.method === 'GET' && (req.path.startsWith('/assets/') || req.path === '/favicon.ico')) return next();
    res.set('Retry-After', '120').set('Cache-Control', 'no-store').status(503);
    if (req.path.startsWith('/api/')) return res.json({ error: 'Database recovery is in progress. Retry after the site returns.' });
    res.type('text').send('Database recovery is in progress. Please try again shortly.');
  });
  // Text assets are sent compressed (src/compression.js); images and everything else come from express.static.
  app.use('/assets', compressAssets(path.join(__dirname, '../public'), { maxAgeSeconds: config.production ? 3600 : 0 }));
  app.use('/assets', express.static(path.join(__dirname, '../public'), { maxAge: config.production ? '1h' : 0, index: false }));
  app.use(compressResponses());
  // Browsers and bookmark tools also ask for /favicon.ico directly; answer with the current logo icon.
  app.get('/favicon.ico', (req, res) => res.type('png').set('Cache-Control', 'public, max-age=86400').sendFile(path.join(__dirname, '../public/favicon.png')));
  // Stripe webhook: registered before the body parsers and session/CSRF checks, because Stripe signs the raw
  // body and does not send a session. The signature (src/donations.js) is the authentication.
  app.post('/stripe/webhook', express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    const event = stripe.verifyWebhook(req.body, req.get('stripe-signature'));
    if (!event) return res.status(400).json({ error: 'Invalid signature.' });
    try {
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') await recordDonation(db, event.data?.object);
      // Monthly gifts: later monthly charges, failed payments and cancellations (src/recurring-gifts.js).
      else if (event.type === 'invoice.paid') await require('./recurring-gifts').recordInvoice(db, event.data?.object);
      else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') await require('./recurring-gifts').updateSubscription(db, event.data?.object, event.type === 'customer.subscription.deleted');
      res.json({ received: true });
    } catch (error) {
      console.error(JSON.stringify({ event: 'stripe.webhook_failed', code: error.code || error.name }));
      res.status(500).json({ error: 'Could not record the event.' });
    }
  });
  // Provider callbacks authenticate with Twilio's HMAC, independently of browser sessions/CSRF.
  for(const route of ['/messages/twilio/inbound','/messages/twilio/status'])app.post(route,express.urlencoded({extended:false,limit:'16kb'}),async(req,res)=>{
    const ok=await require('./customer-messages').twilioWebhook(db,config,route,req.body,req.get('x-twilio-signature'));
    return ok?res.type('text/xml').send('<Response/>'):res.status(403).send('Invalid signature.');
  });
  const sessionPool = new Pool({ ...config.connection, max: 5 });
  const sessionStore = new PgStore({ pool: sessionPool, tableName: 'sessions', createTableIfMissing: false });
  sessionStore.on('error', () => console.error('Session store unavailable'));
  app.use(session({ store: sessionStore, name: 'srca.sid', secret: config.sessionSecret, resave: false, saveUninitialized: false,
    cookie: { httpOnly: true, secure: config.production, sameSite: 'lax', maxAge: 8 * 3600000 } }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  app.use(express.json({ limit: '96kb' }));
  app.use(async (req, res, next) => {
    try {
      req.user = req.session.userId ? await db('staff_users').select('id', 'display_name', 'email', 'role', 'auth_version', 'permission_override', 'login_name', 'test_login_until').where({ id: req.session.userId, active: true }).first() : null;
      if (req.user && req.user.auth_version !== (req.session.authVersion || 1)) req.user = null;
      if (require('./test-login').isTestAccount(req.user) && !require('./test-login').available(req.user)) req.user = null;
      if (!req.user) delete req.session.userId;
      if (!req.user) req.user = await fieldDevices.resolve(db,req,res,config);
      req.session.csrf ||= crypto.randomBytes(32).toString('hex');
      req.user = await access.load(db, req.user);
      req.realUser = req.user;
      if(req.realUser?.role==='admin' && req.session.rolePreview){
        const role=await db('staff_roles').where({slug:req.session.rolePreview}).whereNull('deleted_at').first();
        if(role){req.user={...req.realUser,role:role.slug,role_name:role.name,permissions:role.permissions,permission_override:null,readOnlyPreview:true};res.locals.rolePreview=role.name;}
        else delete req.session.rolePreview;
      }
      res.locals.can = key => access.can(req.user,key);
      res.locals.user = req.user;
      res.locals.csrf = req.session.csrf;
      res.locals.path = req.path;
      res.locals.formatDate = value => value ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'Pacific/Guadalcanal' }).format(new Date(value)) : 'Not yet published';
      res.set('Cache-Control', 'no-store');
      // Edit mode (editors and admins): public pages outline each editable part with an Edit button
      // (public/edit-mode.js). edit(target, label) adds the data attributes only while edit mode is on.
      const editMode = Boolean(req.user && access.can(req.user,'content.edit') && !req.user.readOnlyPreview && req.session.editMode);
      const escapeAttr = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      res.locals.editMode = editMode;
      res.locals.edit = (target, label) => editMode ? ` data-edit="${escapeAttr(target)}" data-edit-label="${escapeAttr(label)}"` : '';
      res.locals.embed = req.query.embed === '1' || req.body?.embed === '1';
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !safeEqual(req.get('X-CSRF-Token') || req.body?._csrf, req.session.csrf)) {
        return req.path.startsWith('/api/') ? res.status(403).json({ error: req.path.startsWith('/api/crm/') ? 'Refresh your CRM session and review the latest board before trying again.' : 'Refresh your session before trying again. Your saved entries are safe.' }) : res.status(403).render('message', { title: 'Please refresh', message: 'This form has expired. Go back, refresh the page, and try again.' });
      }
      if(req.user?.readOnlyPreview && ((!['GET','HEAD','OPTIONS'].includes(req.method) && !['/admin/roles/preview/stop','/logout'].includes(req.path)) || req.path==='/admin/contacts/export')){
        return req.path.startsWith('/api/') ? res.status(403).json({error:'Role preview is read-only. Exit preview to make changes.'}) : res.status(403).render('message',{title:'Read-only role preview',message:'Exit role preview before saving changes.'});
      }
      next();
    } catch (error) { next(error); }
  });
  app.use(async (req,res,next)=>{
    if(!/^\/(admin|login|staff|api\/crm)(\/|$)/.test(req.path))return next();
    try {
      if(req.path.startsWith('/admin')&&!req.user)return next();
      const preview=await publishing.previewRevision(db,req.user,typeof req.query.preview==='string'?req.query.preview:null);
      const site=await publishing.siteForRequest(db,preview);
      res.locals.t=(key,text)=>site.words[key]??text;
      res.locals.preview=preview;
      next();
    } catch(error){next(error);}
  });
  const storage = createStorage(config);
  mountInlineCopy(app,{db});
  mountEditorAi(app,{db,config,editorAi});
  mountSiteChanges(app,{db,config,editorAi,siteGithub});
  mountAuth(app, { db, config });
  mountRoles(app, { db });
  mountDonorUpdates(app, { db });
  mountProjects(app, { db });
  mountUniversity(app, { db });
  mountReplyDrafts(app, { db, config, editorAi });
  mountRelationships(app, { db });
  mountStaff(app, { db, config, emergency });
  mountCommunications(app, { db, config });
  mountPublic(app, { db, config, storage, external, stripe });
  mountAdmin(app, { db, config, external, storage });
  mountDatabaseRecovery(app, { db, config, emergency, recovery, liveRecovery });
  mountField(app, { db, config, storage });
  app.use((req, res) => req.path.startsWith('/api/') ? res.status(404).json({ error: 'Not found.' }) : res.status(404).render('message', { title: 'Page not found', message: 'Choose a page from the navigation to continue.' }));
  // Messages people see: our own errors (fail(), validation) carry a written message. Database constraint and
  // request-parsing errors get plain wording instead of their raw text, which can include SQL or internals.
  const DATABASE_MESSAGES = {
    23505: 'That already exists. Refresh the page to see the current version.',
    23503: 'That record changed or was removed. Refresh the page and try again.',
    23514: 'One of the values isn’t allowed. Check the form and try again.',
    '22P02': 'That link or value isn’t valid. Go back and try again.',
  };
  const BODY_MESSAGES = {
    'entity.parse.failed': 'We couldn’t read what was sent. Refresh the page and try again.',
    'entity.too.large': 'That was too large to send. Try a smaller file or shorter text.',
  };
  // A same-site page to return to (the Referer), so an error never strands someone.
  const backLink = req => {
    try { const from = new URL(req.get('Referer') || '', config.origin); if ((from.host === req.get('host') || from.origin === new URL(config.origin).origin) && from.pathname !== req.path) return from.pathname + from.search; } catch { /* no usable Referer */ }
    return req.path.startsWith('/admin') ? '/admin' : null;
  };
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const known = DATABASE_MESSAGES[error.code] || BODY_MESSAGES[error.type];
    const status = (BODY_MESSAGES[error.type] && error.status) || (DATABASE_MESSAGES[error.code] ? 400 : error.status) || 500;
    const safeAiError = (req.path === '/api/content/ai/suggest' || req.path.startsWith('/api/content/ai/code/')) && error instanceof EditorAiError;
    const message = known || (status < 500 || safeAiError ? error.message : 'We could not complete this request. Please try again.');
    if (status >= 500) console.error(JSON.stringify({ event: 'request.failed', code: error.code || error.name }));
    if (req.path.startsWith('/api/')) return res.status(status).json({ error: message, ...(safeAiError ? { code: error.reason } : {}) });
    res.status(status).render('message', { title: status === 409 ? 'Review needed' : 'Please check your request', message, back: backLink(req) });
  });
  return { app, sessionStore: { close: async () => { await sessionStore.close(); await sessionPool.end(); } } };
}
module.exports = { createApp };
