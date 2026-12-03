const crypto = require('node:crypto'),
  access = require('../access'),
  ai = require('../editor-ai');
const { audit } = require('../security');
const { createSiteGithub } = require('../site-github');
const { createSiteChanges, fail, sha } = require('../site-changes');
function mountSiteChanges(app, { db, config, editorAi, siteGithub = createSiteGithub(config) }) {
  const engine = createSiteChanges({ github: siteGithub, editorAi, db }),
    proposer = access.requirePermission('site.propose'),
    deployer = access.requirePermission('site.deploy'),
    editor = (req, res, next) =>
      access.can(req.user, 'site.propose') || access.can(req.user, 'site.deploy')
        ? next()
        : access.requirePermission('site.propose')(req, res, next);
  const enabled = (req, res, next) =>
    req.session.editMode && !req.user.readOnlyPreview
      ? next()
      : next(fail('Enable edit mode to use code proposals.', 403));
  const authorize = async (user) => {
    const current = await db.transaction((tx) => access.current(tx, user));
    if (!access.can(current, 'site.propose') || current?.readOnlyPreview)
      throw fail('Your editing access changed. Sign in again.', 403);
  };
  const id = (req) => {
    const value = Number(req.params.pr);
    if (!Number.isSafeInteger(value) || value < 1) throw fail('Invalid proposal.');
    return value;
  };
  const recorded = async (number) => {
    const event = await db('audit_events')
      .where({ action: 'site_change.proposed' })
      .whereRaw("detail->>'pr' = ?", [String(number)])
      .first();
    if (!event) throw fail('This PR was not created by the site assistant.', 404);
    return event.detail;
  };
  const proposal = async (gh, number) => {
    const record = await recorded(number),
      pr = await gh('/pulls/' + number);
    if (
      pr.head?.repo?.full_name !== siteGithub.repository ||
      pr.base?.ref !== 'main' ||
      !/^ai\/site-[a-f0-9-]{36}$/.test(pr.head?.ref || '') ||
      pr.head.sha !== record.head
    )
      throw fail(
        'The proposal head changed outside this assistant. Review it in GitHub and create a fresh site proposal.',
        409,
      );
    return { record, pr };
  };
  async function runs(gh, number) {
    const result = await gh('/actions/workflows/site-deploy.yml/runs?event=workflow_dispatch&per_page=100');
    return result.workflow_runs.filter((r) => r.display_title === 'Deploy site proposal #' + number);
  }
  async function validation(gh, pr) {
    const result = await gh(
      '/actions/workflows/site-validation.yml/runs?head_sha=' +
        pr.head.sha +
        '&event=pull_request&per_page=20',
    );
    const run = result.workflow_runs.find(
      (r) => r.head_sha === pr.head.sha && r.pull_requests?.some((p) => p.number === pr.number),
    );
    return {
      ready: run?.status === 'completed' && run.conclusion === 'success',
      state: run ? (run.status === 'completed' ? run.conclusion : run.status) : 'queued',
      url: run?.html_url || null,
    };
  }
  app.get('/api/content/ai/code/status', editor, enabled, async (req, res) => {
    const events = await db('audit_events')
      .where({ action: 'site_change.proposed' })
      .orderBy('created_at', 'desc')
      .limit(20);
    res.json({
      configured: engine.configured,
      deploymentEnabled: !!config.siteDeployEnabled && access.can(req.user, 'site.deploy'),
      repository: siteGithub.repository,
      proposals: events.map((e) => ({ number: e.detail.pr, head: e.detail.head })),
    });
  });
  app.post('/api/content/ai/code/proposals', proposer, enabled, async (req, res) => {
    if (!engine.configured) throw fail('The owner must connect the repository GitHub App first.', 503);
    const input = ai.validateInput({ ...req.body, history: [] });
    ai.checkPrivateText(input.prompt);
    if (req.body.codeConsent !== true)
      throw fail(
        'Confirm that tracked repository source will be sent to your provider and that up to two requests can charge your API account.',
      );
    const key = ai.connection(req.session, req.user, input.provider, config);
    if (!key) throw fail('Connect your own API account first.');
    const limitKey = crypto
      .createHmac('sha256', config.sessionSecret)
      .update('site-code:' + req.user.id)
      .digest('hex');
    const limit = await db.raw(
      `INSERT INTO request_limits(key,hits,reset_at) VALUES (?,1,now()+interval '15 minutes') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN request_limits.reset_at<=now() THEN 1 ELSE request_limits.hits+1 END, reset_at=CASE WHEN request_limits.reset_at<=now() THEN now()+interval '15 minutes' ELSE request_limits.reset_at END RETURNING hits`,
      [limitKey],
    );
    if (limit.rows[0].hits > 3)
      throw fail(
        'Limit reached: three code proposals per 15 minutes. Each can use two provider requests.',
        429,
      );
    const user = { ...req.user };
    const job = await engine.start({
      ...input,
      key,
      userId: user.id,
      authorize: () => authorize(user),
      record: (detail) => audit(db, user.id, 'site_change.proposed', 'site_change', null, detail),
    });
    res.status(202).json(job);
  });
  app.get('/api/content/ai/code/jobs/:job', editor, enabled, async (req, res) =>
    res.json(await engine.job(req.params.job, req.user.id)),
  );
  app.get('/api/content/ai/code/proposals/:pr', editor, enabled, async (req, res) => {
    const gh = await siteGithub.client(),
      { pr } = await proposal(gh, id(req)),
      files = await gh('/pulls/' + pr.number + '/files?per_page=100');
    const check = pr.merged ? null : await validation(gh, pr),
      deployments = pr.merged ? await runs(gh, pr.number) : [];
    res.json({
      number: pr.number,
      url: pr.html_url,
      summary: pr.body,
      title: pr.title,
      head: pr.head.sha,
      merged: pr.merged,
      closed: pr.state === 'closed',
      check,
      files: files.map((f) => ({
        path: f.filename,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
        patch: f.patch || 'Diff too large to display here. Review this file in GitHub.',
      })),
      deploymentEnabled: !!config.siteDeployEnabled && access.can(req.user, 'site.deploy'),
      deployment: deployments[0]
        ? {
            state: deployments[0].status === 'completed' ? deployments[0].conclusion : deployments[0].status,
            url: deployments[0].html_url,
          }
        : null,
    });
  });
  app.post('/api/content/ai/code/proposals/:pr/deploy', deployer, enabled, async (req, res) => {
    const number = id(req);
    if (req.body.confirmation !== 'DEPLOY LIVE' || !sha(req.body.head))
      throw fail('Review the diff and type DEPLOY LIVE to approve this exact revision.');
    if (!config.siteDeployEnabled)
      throw fail('The owner must finish the AWS deployment connection first.', 503);
    const result = await db.transaction(async (tx) => {
      await tx.raw("SELECT pg_advisory_xact_lock(hashtext('srca-site-deploy'))");
      const current = await access.current(tx, req.user);
      if (!access.can(current, 'site.deploy')) throw fail('Your deployment access changed.', 403);
      const gh = await siteGithub.client(),
        { pr, record } = await proposal(gh, number);
      if (pr.head.sha !== req.body.head) throw fail('The proposal changed. Review the latest diff.', 409);
      const main = await gh('/git/ref/heads/main');
      let mergeSha = pr.merge_commit_sha;
      if (!pr.merged) {
        if (pr.state !== 'open' || pr.draft)
          throw fail('This proposal is closed or a draft. Review it in GitHub.', 409);
        if (main.object.sha !== record.base)
          throw fail(
            'Main has changed since this proposal. Create a fresh proposal so teammate changes are included.',
            409,
          );
        if (!(await validation(gh, pr)).ready)
          throw fail('GitHub validation must pass before deployment.', 409);
        await audit(tx, req.user.id, 'site_change.approved', 'site_change', null, {
          pr: number,
          head: pr.head.sha,
        });
        const merged = await gh('/pulls/' + number + '/merge', {
          method: 'PUT',
          body: { sha: pr.head.sha, merge_method: 'merge' },
        });
        if (!merged.merged) throw fail('GitHub did not merge this proposal.', 409);
        mergeSha = merged.sha;
      } else if (main.object.sha !== mergeSha)
        throw fail(
          'A newer main revision exists. Deploy the current reviewed revision through the normal release process.',
          409,
        );
      const existing = await runs(gh, number);
      if (existing.some((r) => r.status !== 'completed' || r.conclusion === 'success'))
        return {
          merged: true,
          message: 'Deployment is already queued, running or completed. Refresh its status.',
        };
      const recent = await tx('audit_events')
        .where({ action: 'site_change.deployment_requested' })
        .whereRaw("detail->>'pr' = ?", [String(number)])
        .where('created_at', '>', new Date(Date.now() - 120000))
        .first();
      if (recent && !existing.length)
        return {
          merged: true,
          message: 'Deployment was just requested. Allow GitHub two minutes to index the run, then refresh.',
        };
      // GitHub merging is external to the DB transaction; dispatch failure is recoverable by retrying this exact merged PR.
      try {
        await gh('/actions/workflows/site-deploy.yml/dispatches', {
          method: 'POST',
          body: { ref: 'main', inputs: { source_sha: mergeSha, proposal: String(number) } },
        });
      } catch {
        return {
          failed: true,
          message:
            'The PR is merged but deployment could not be queued. Refresh the proposal, then retry Approve and deploy; no second merge is needed.',
        };
      }
      await audit(tx, req.user.id, 'site_change.deployment_requested', 'site_change', null, {
        pr: number,
        head: pr.head.sha,
        merge: mergeSha,
      });
      return {
        merged: true,
        message:
          'Merged. AWS deployment queued; refresh to follow the workflow. A merge alone does not mean the live site is updated.',
      };
    });
    if (result.failed) throw fail(result.message, 502);
    res.json(result);
  });
}
module.exports = { mountSiteChanges };
