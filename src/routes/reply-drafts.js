// AI reply drafts on the CRM contact page (src/reply-drafts.js). Staff with crm.contact who can work on the lead
// connect their own AI account for this sign-in, then ask for a first-reply draft. The result is shown once on
// the contact page (kept in the session, not the database) for the staff member to edit and copy.
const crypto = require('node:crypto');
const access = require('../access');
const ai = require('../editor-ai');
const replies = require('../reply-drafts');
const v = require('../validation');
const { audit } = require('../security');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function mountReplyDrafts(app, { db, config, editorAi }) {
  const contacters = access.requirePermission('crm.contact');
  const saveSession = req => new Promise((resolve, reject) => req.session.save(e => (e ? reject(e) : resolve())));
  const back = id => `/admin/contacts/${id}#ai-reply`;
  // Make the connected accounts and any one-time draft available to the contact page's drafts section.
  app.use('/admin/contacts/:id', (req, res, next) => {
    if (req.method !== 'GET' || !req.user || req.path !== '/') return next();
    res.locals.aiReplyAccounts = ai.accounts(req.session, req.user, config).map(({ id, label, models, connected, keyUrl }) => ({ id, label, models, connected, keyUrl }));
    res.locals.aiReplyRedact = replies.redact;
    const result = req.session.aiReply;
    if (result && result.contactId === req.params.id) { res.locals.aiReply = result; delete req.session.aiReply; }
    next();
  });
  app.post('/admin/ai/reply-account', contacters, async (req, res) => {
    const contactId = v.uuid(req.body.contact_id);
    try {
      if (req.body.billing_consent !== 'yes') throw fail('Confirm that drafts are charged to your own AI account.');
      ai.connect(req.session, req.user, req.body.provider, String(req.body.key || ''), config);
      await audit(db, req.user.id, 'reply_ai.connected', 'staff', req.user.id, { provider: req.body.provider });
    } catch (error) { if (error.status !== 400) throw error; req.session.aiReply = { contactId, error: error.message }; }
    await saveSession(req); res.redirect(303, back(contactId));
  });
  // Staff approval of an AI draft: records who approved it, then opens the reviewed text in the staff member's own
  // email app (mailto). The server never sends AI-written text itself.
  app.post('/admin/contacts/:id/ai-reply/approve', contacters, async (req, res) => {
    const contactId = v.uuid(req.params.id);
    try {
      await access.contactAccess(db, req.user, contactId, true);
      if (req.body.reviewed !== 'yes') throw fail('Tick the box to confirm you reviewed the draft before approving it.');
      const subject = v.text(req.body.subject, 'subject', 200).replace(/[\r\n]+/g, ' '), body = v.text(req.body.body, 'reply', 4000);
      const contact = await db('contacts').where({ id: contactId }).select('email').first();
      if (!contact?.email) throw fail('This lead has no email address. Copy the reply and use the phone number instead.');
      const [provider = '', model = ''] = String(req.body.choice || '').split(':');
      await audit(db, req.user.id, 'reply_ai.approved', 'contact', contactId, { provider: provider.slice(0, 20), model: model.slice(0, 60) });
      res.redirect(303, `mailto:${encodeURIComponent(contact.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
    } catch (error) {
      if (!error.status || error.status >= 500) throw error;
      req.session.aiReply = { contactId, error: error.message, subject: req.body.subject, body: req.body.body };
      await saveSession(req); res.redirect(303, back(contactId));
    }
  });
  app.post('/admin/contacts/:id/ai-reply', contacters, async (req, res) => {
    const contactId = v.uuid(req.params.id);
    try {
      await access.contactAccess(db, req.user, contactId, true, 'crm.contact');
      if (req.body.source_consent !== 'yes') throw fail('Confirm you reviewed the summary and removed personal and beneficiary details.');
      const [provider = '', model = ''] = String(req.body.choice || '').split(':');
      ai.validateInput({ provider, model, prompt: 'Reply draft' });
      const key = ai.connection(req.session, req.user, provider, config);
      if (!key) throw fail('Connect your own AI account for this sign-in first.');
      const limitKey = crypto.createHmac('sha256', config.sessionSecret).update('reply-ai:' + req.user.id).digest('hex');
      const limit = await db.raw(`INSERT INTO request_limits(key,hits,reset_at) VALUES (?,1,now()+interval '15 minutes') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN request_limits.reset_at<=now() THEN 1 ELSE request_limits.hits+1 END, reset_at=CASE WHEN request_limits.reset_at<=now() THEN now()+interval '15 minutes' ELSE request_limits.reset_at END RETURNING hits`, [limitKey]);
      if (limit.rows[0].hits > 20) throw fail('You have asked for 20 AI drafts in 15 minutes. Wait a little, or use the template drafts.', 429);
      await audit(db, req.user.id, 'reply_ai.requested', 'contact', contactId, { provider, model });
      const draft = await replies.draft(db, editorAi, { provider, model, key, contactId, summary: req.body.summary });
      req.session.aiReply = { contactId, ...draft, provider, model };
    } catch (error) {
      if (!error.status || error.status >= 500 && error.status !== 502) throw error;
      // Provider and validation messages from editor-ai never include keys or raw provider output.
      req.session.aiReply = { contactId, error: error.message };
    }
    await saveSession(req); res.redirect(303, back(contactId));
  });
}
module.exports = { mountReplyDrafts };
