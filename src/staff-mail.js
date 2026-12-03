// Administrative invitations use the same verified Resend sender as customer replies, independently
// of the customer automatic-reply switch. Tokens stay out of logs and are never stored in mail history.
const { decrypt, audit } = require('./security');
const { senderKey, emailReady } = require('./customer-messages');
async function invitation(db, config, actor, created, fetcher = globalThis.fetch) {
  const url = `${config.origin}/staff/accept#${created.token}`;
  const subject = 'Your SRCA staff invitation';
  const text = `Hello ${created.display_name},\n\nYou have been invited to the SRCA staff workspace. Set your own password and authenticator using this private, one-time link:\n\n${url}\n\nThis invitation expires ${new Date(created.expires_at).toISOString()}. Do not forward it.\n\nSRCA team`;
  const draft =
    'mailto:' +
    encodeURIComponent(created.email) +
    '?subject=' +
    encodeURIComponent(subject) +
    '&body=' +
    encodeURIComponent(text);
  const settings = await db('customer_message_settings').where({ id: 1 }).first();
  if (!settings || !emailReady(settings, 'email')) return { ...created, url, draft, delivery: 'draft' };
  try {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: 'Bearer ' + decrypt(settings.resend_key_encrypted, senderKey(config)),
        'Content-Type': 'application/json',
        'Idempotency-Key': 'srca/invite/' + created.id,
      },
      body: JSON.stringify({
        from: `${settings.from_name} <${settings.from_email}>`,
        to: [created.email],
        subject,
        text,
        ...(settings.reply_to ? { reply_to: settings.reply_to } : {}),
      }),
    });
    if (!response.ok) throw Error('provider');
    await audit(db, actor.id, 'staff.invitation_email_accepted', 'staff_invitation', created.id);
    return { ...created, url, delivery: 'accepted' };
  } catch {
    // An uncertain network result may already have delivered. Explicit fallback never silently retries.
    return { ...created, url, draft, delivery: 'uncertain' };
  }
}
module.exports = { invitation };
