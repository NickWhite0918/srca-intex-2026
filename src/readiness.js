const access = require('./access');
const { audit } = require('./security');
const { ready } = require('./customer-messages');
const { PRIVACY_NOTICE_VERSION } = require('./privacy');
const v = require('./validation');
const TOPICS = {
  policies: [
    'SRCA policy approval',
    'Record the approval owner and evidence for the current privacy/cookie/giving notices.',
  ],
  ownership: [
    'Organization ownership',
    'Confirm at least two accountable admins and who owns AWS, GitHub, DNS, Stripe, email and Slack.',
  ],
  recovery: [
    'Backup restore rehearsal',
    'Record an actual restore into a separate private target: backup, date, operator, verification and target cleanup. A snapshot alone is not proof of restoration.',
  ],
  handoff: [
    'Independent handoff rehearsal',
    'A second person must invite a disposable account, sign in with MFA, correct/sync/review a report and recover access. Record their name, date and evidence.',
  ],
};
async function page(db, user, config) {
  if (user.role !== 'admin') return null;
  const [projects, senders, slack, reviews, admins] = await Promise.all([
    db('initiatives').where({ active: true, is_demo: false }).count('* as n').first(),
    db('customer_message_settings').where({ id: 1 }).first(),
    db('communication_settings').where({ id: 1 }).first(),
    db('readiness_reviews').select('*'),
    db('staff_users').where({ active: true, role: 'admin' }).whereNull('deleted_at').whereNull('login_name').count('* as n').first(),
  ]);
  const checks = [
    {
      label: 'Real field projects',
      status:
        Number(projects.n) > 0
          ? `${projects.n} active real projects/businesses`
          : 'Needs setup: only examples or no active projects',
      href: '/admin/projects',
    },
    {
      label: 'Payments',
      status: !config.stripeSecretKey
        ? 'Not connected'
        : config.stripeSecretKey.startsWith('sk_test_')
          ? 'Sandbox only — no real payments'
          : config.stripeWebhookSecret
            ? 'Live credentials configured — acceptance check still required'
            : 'Live key present; webhook missing',
      href: '/admin/contacts#giving',
    },
    {
      label: 'Email & SMS',
      status: `Email ${senders && ready(senders, 'email') ? 'sender configured' : 'not ready'} · SMS ${senders && ready(senders, 'sms') ? 'configured' : 'not ready'}. Configuration does not verify DNS or delivery.`,
      href: '/admin/contacts#automatic-messages',
    },
    {
      label: 'Slack alerts',
      status:
        slack?.webhook_encrypted && slack.slack_enabled ? 'Enabled; check delivery history' : 'Not enabled',
      href: '/admin/settings#delivery',
    },
    {
      label: 'Website admin coverage',
      status: `${admins.n} permanent active Admin accounts (temporary test access excluded). AWS/GitHub ownership is confirmed separately below.`,
      href: '/admin/team',
    },
  ];
  return {
    checks,
    topics: Object.entries(TOPICS).map(([key, [label, help]]) => {
      const review = reviews.find((r) => r.topic === key);
      return {
        key,
        label,
        help,
        review,
        complete: Boolean(
          review?.confirmed && (key !== 'policies' || review.policy_version === PRIVACY_NOTICE_VERSION),
        ),
      };
    }),
    policyVersion: PRIVACY_NOTICE_VERSION,
  };
}
async function save(db, actor, input) {
  return db.transaction(async (tx) => {
    const user = await access.current(tx, actor);
    if (user.role !== 'admin') throw access.fail('Only Admin can record acceptance evidence.');
    const topic = v.choice(input.topic, Object.keys(TOPICS), 'acceptance topic');
    const evidence = v.text(input.evidence || '', 'evidence', 1000, input.confirmed === 'yes');
    await tx('readiness_reviews')
      .insert({
        topic,
        evidence,
        confirmed: input.confirmed === 'yes',
        policy_version: PRIVACY_NOTICE_VERSION,
        reviewed_by: user.id,
      })
      .onConflict('topic')
      .merge({
        evidence,
        confirmed: input.confirmed === 'yes',
        policy_version: PRIVACY_NOTICE_VERSION,
        reviewed_by: user.id,
        reviewed_at: tx.fn.now(),
      });
    await audit(tx, user.id, 'readiness.reviewed', 'readiness', null, {
      topic,
      confirmed: input.confirmed === 'yes',
    });
  });
}
module.exports = { page, save };
