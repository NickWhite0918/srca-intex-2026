const crypto = require('node:crypto'),
  access = require('../access'),
  ai = require('../editor-ai');
const { snapshot } = require('./inline-copy'),
  { resolve } = require('../inline-copy'),
  { audit } = require('../security');
const fail = (message, status = 400) => Object.assign(Error(message), { status });
function mountEditorAi(app, { db, config, editorAi }) {
  const editor = access.requirePermission('content.edit');
  const enabled = (req, res, next) =>
    req.session.editMode && !req.user.readOnlyPreview
      ? next()
      : next(fail('Enable edit mode before connecting or using AI.', 403));
  const saveSession = (req) =>
    new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));
  app.get('/api/content/ai/accounts', editor, enabled, (req, res) =>
    res.json({
      providers: ai.accounts(req.session, req.user, config),
      requestLimit: 20,
      windowMinutes: 15,
      outputTokenLimit: 4096,
    }),
  );
  app.post('/api/content/ai/connect', editor, enabled, async (req, res) => {
    if (req.body.billingConsent !== true)
      throw fail('Confirm that requests can charge your own API account.');
    ai.connect(req.session, req.user, req.body.provider, req.body.key, config);
    await audit(db, req.user.id, 'editor_ai.connected', 'staff', req.user.id, {
      provider: req.body.provider,
    });
    await saveSession(req);
    res.json({ connected: true });
  });
  app.post('/api/content/ai/disconnect', editor, enabled, async (req, res) => {
    if (!Object.hasOwn(ai.PROVIDERS, req.body.provider)) throw fail('Choose OpenAI, Claude or Gemini.');
    if (req.session.editorAi) delete req.session.editorAi[req.body.provider];
    await audit(db, req.user.id, 'editor_ai.disconnected', 'staff', req.user.id, {
      provider: req.body.provider,
    });
    await saveSession(req);
    res.json({ connected: false });
  });
  app.post('/api/content/ai/suggest', editor, enabled, async (req, res) => {
    const input = ai.validateInput(req.body),
      binding = resolve(req.body.target, req.body.field, req.user);
    ai.permittedField(binding);
    const source = await snapshot(db, req.user, req.body.target, req.body.field);
    if (!Number.isSafeInteger(req.body.version) || req.body.version !== source.version)
      throw fail('This wording changed. Cancel and reopen it before asking AI.', 409);
    const key = ai.connection(req.session, req.user, input.provider, config);
    if (!key) throw fail('Connect your own API account for this sign-in first.', 400);
    for (const value of [source.value, input.prompt, ...input.history.map((m) => m.content)])
      ai.checkPrivateText(value);
    const limitKey = crypto
      .createHmac('sha256', config.sessionSecret)
      .update('editor-ai:' + req.user.id)
      .digest('hex');
    const limit = await db.raw(
      `INSERT INTO request_limits(key,hits,reset_at) VALUES (?,1,now()+interval '15 minutes') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN request_limits.reset_at<=now() THEN 1 ELSE request_limits.hits+1 END, reset_at=CASE WHEN request_limits.reset_at<=now() THEN now()+interval '15 minutes' ELSE request_limits.reset_at END RETURNING hits`,
      [limitKey],
    );
    if (limit.rows[0].hits > 20)
      throw fail('You have reached 20 AI requests in 15 minutes. Wait before trying again.', 429);
    await audit(db, req.user.id, 'editor_ai.requested', 'content', source.itemId, {
      provider: input.provider,
      model: input.model,
    });
    const answer = await editorAi.suggest({ ...input, key, source });
    if (req.session.editorAi?.[input.provider]) {
      req.session.editorAi[input.provider].verifiedAt = Date.now();
      await saveSession(req);
    }
    // Permissions may have changed while a provider was working. Never return a proposal to a revoked session.
    const current = await db.transaction((tx) => access.current(tx, req.user));
    if (!access.can(current, 'content.edit')) throw fail('Your editing access changed. Sign in again.', 403);
    resolve(source.target, source.field, current);
    const latest = await snapshot(db, current, source.target, source.field);
    if (latest.version !== source.version)
      throw fail(
        'Someone changed this wording while AI was working. Reopen it to use the latest version.',
        409,
      );
    res.json({
      ...ai.validateAnswer(answer, source.max),
      source: { target: source.target, field: source.field, value: source.value, version: source.version },
      provider: input.provider,
      model: input.model,
    });
  });
}
module.exports = { mountEditorAi };
