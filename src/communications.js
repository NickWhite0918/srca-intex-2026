const crypto = require('node:crypto');
const v = require('./validation');
const { encrypt, decrypt, audit } = require('./security');
const TYPES = Object.freeze(['donor', 'funder', 'university', 'business', 'volunteer', 'other', 'donation']);
const EVENTS = Object.freeze({ lead: 'on_lead', inquiry: 'on_inquiry', donation: 'on_donation', assignment: 'on_assignment' });
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const bool = value => value === 'yes';
function version(value) {
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw fail('Refresh this page before saving.');
  return Number(value);
}
function webhook(value) {
  let url;
  try { url = new URL(value); } catch { throw fail('Enter the private Slack incoming webhook URL.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'hooks.slack.com' || url.port || url.username || url.password || url.search || url.hash || !/^\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(url.pathname)) throw fail('Use a Slack incoming webhook URL beginning https://hooks.slack.com/services/.');
  return url.href;
}
const connectionKey = config => Buffer.from(crypto.hkdfSync('sha256', config.encryptionKey, Buffer.alloc(0), Buffer.from('srca-slack-webhook-v1'), 32));
function templateText(value, name, maximum) {
  const text = v.text(value, name, maximum);
  const unknown = [...text.matchAll(/\{([^{}]+)\}/g)].map(m => m[1]).filter(key => !['name', 'organization', 'owner_name', 'signature', 'lead_type'].includes(key));
  if (unknown.length) throw fail('Supported placeholders: {name}, {organization}, {owner_name}, {signature}, {lead_type}.');
  return text;
}
function fill(text, values) { return text.replace(/\{(name|organization|owner_name|signature|lead_type)\}/g, (_, key) => values[key] || ''); }
function phoneNumber(value) {
  const phone = String(value || '').replace(/[\s().-]/g, '');
  return /^\+?\d{5,20}$/.test(phone) ? phone : '';
}
async function settingsPage(db) {
  const [row, templates, notifications] = await Promise.all([
    db('communication_settings').where({ id: 1 }).first(), db('message_templates').orderBy('type'),
    db('notification_outbox').select('id', 'kind', 'status', 'attempts', 'last_error', 'created_at', 'sent_at').orderBy('created_at', 'desc').limit(20),
  ]);
  if (!row) throw fail('Message settings are not initialized. Run the communications migration.', 503);
  const { webhook_encrypted, ...settings } = row;
  return { settings: { ...settings, connected: Boolean(webhook_encrypted) }, templates, notifications };
}
async function saveSettings(db, actor, input, config) {
  const values = {};
  for (const key of ['slack_enabled', 'on_lead', 'on_inquiry', 'on_donation', 'on_assignment', 'email_drafts_enabled', 'sms_drafts_enabled']) values[key] = bool(input[key]);
  for (const key of ['workspace_label', 'channel_label']) values[key] = v.text(input[key] || '', key, 100, false);
  values.signature = v.text(input.signature, 'signature', 300);
  // Never echo the supplied URL, including when a later validation fails.
  const supplied = v.text(input.webhook || '', 'Slack connection', 600, false);
  const encoded = supplied ? encrypt(webhook(supplied), connectionKey(config)) : null;
  const join = v.text(input.slack_join_url || '', 'Slack team invitation', 1000, false);
  if(join){
    let url;try{url=new URL(join);}catch{throw fail('Use the Slack workspace invitation link.');}
    if(url.protocol!=='https:'||url.hostname!=='join.slack.com'||url.port||url.username||url.password||url.search||url.hash||!/^\/t\/[\w-]+\/shared_invite\/[\w-]+$/.test(url.pathname))throw fail('Use an HTTPS join.slack.com workspace invitation link.');
    values.slack_join_url=url.href;
  }else if(input.clear_slack_join==='yes')values.slack_join_url=null;
  return db.transaction(async tx => {
    const current = await tx('communication_settings').where({ id: 1 }).forUpdate().first();
    if (current.version !== version(input.version)) throw fail('Another administrator changed these settings. Refresh and review them.', 409);
    if (values.slack_enabled && !encoded && !current.webhook_encrypted) throw fail('Add a Slack connection before enabling alerts.');
    await tx('communication_settings').where({ id: 1 }).update({ ...values, ...(encoded ? { webhook_encrypted: encoded } : {}), version: current.version + 1, updated_by: actor.id, updated_at: tx.fn.now() });
    await audit(tx, actor.id, 'communications.settings_changed', 'communication_settings', null, { slack_enabled: values.slack_enabled, connection_changed: Boolean(encoded) });
  });
}
async function saveTemplate(db, actor, type, input) {
  v.choice(type, TYPES, 'template');
  const values = { subject: templateText(input.subject, 'subject', 200).replace(/[\r\n]/g, ' '), email_body: templateText(input.email_body, 'email message', 3000), sms_body: templateText(input.sms_body, 'text message', 1000) };
  return db.transaction(async tx => {
    const current = await tx('message_templates').where({ type }).forUpdate().first();
    if (current.version !== version(input.version)) throw fail('Another administrator edited this template. Refresh before saving.', 409);
    await tx('message_templates').where({ type }).update({ ...values, version: current.version + 1, updated_by: actor.id, updated_at: tx.fn.now() });
    await audit(tx, actor.id, 'communications.template_changed', 'message_template', null, { type });
  });
}
async function drafts(db, contact, selectedType) {
  const settings = await db('communication_settings').where({ id: 1 }).first();
  if (!settings) return null;
  const [gift,inquiry]=await Promise.all([db('donations').where({contact_id:contact.id}).orderBy('received_at','desc').first(),db('inquiries').where({contact_id:contact.id}).orderBy('created_at','desc').first()]);
  const initialType=gift&&(!inquiry||new Date(gift.received_at)>=new Date(inquiry.created_at))?'donation':contact.type;
  const type = TYPES.includes(selectedType) ? selectedType : initialType;
  const template = await db('message_templates').where({ type }).first();
  if (!template) return null;
  const owner = contact.owner_id ? await db('staff_users').select('display_name').where({ id: contact.owner_id }).first() : null;
  const values = { name: contact.display_name, organization: contact.organization || 'your organization', owner_name: owner?.display_name || 'The SRCA team', signature: settings.signature, lead_type: contact.type };
  return { type, types: TYPES, subject: fill(template.subject, values).replace(/[\r\n]/g, ' '), email: fill(template.email_body, values), sms: fill(template.sms_body, values),
    emailEnabled: Boolean(contact.email) && settings.email_drafts_enabled && contact.email_drafts_enabled, smsEnabled: settings.sms_drafts_enabled && contact.sms_drafts_enabled,
    phone: phoneNumber(contact.phone), ownerName: owner?.display_name || 'Unassigned' };
}
async function enqueue(tx, kind, entityId, contactId = null, discriminator = '') {
  if(contactId&&(await tx('contacts').where({id:contactId,is_demo:true}).first()))return;
  if (!EVENTS[kind]) throw fail('Unknown notification event.');
  const settings = await tx('communication_settings').where({ id: 1 }).first();
  if (!settings || !settings.slack_enabled || !settings.webhook_encrypted || !settings[EVENTS[kind]]) return;
  await tx('notification_outbox').insert({ id: crypto.randomUUID(), event_key: `${kind}:${entityId}:${discriminator}`, kind, entity_id: entityId, contact_id: contactId }).onConflict('event_key').ignore();
}
async function retry(db, actor, id) {
  return db.transaction(async tx => {
    const row = await tx('notification_outbox').where({ id: v.uuid(id) }).forUpdate().first();
    if (!row || row.status !== 'failed') throw fail('Only failed alerts can be retried. Refresh the status list.', 409);
    await tx('notification_outbox').where({ id }).update({ status: 'pending', attempts: 0, next_attempt_at: tx.fn.now(), last_error: null });
    await audit(tx, actor.id, 'communications.notification_retried', 'notification', id);
  });
}
async function deliverOne(db, config, fetcher = globalThis.fetch) {
  // The row lock serializes workers across instances; delivery is outside the inquiry transaction.
  // A crash after Slack accepts but before commit can repeat an alert (at-least-once delivery).
  return db.transaction(async tx => {
    const settings = await tx('communication_settings').where({ id: 1 }).first();
    if (!settings || !settings.slack_enabled || !settings.webhook_encrypted) return false;
    const enabledKinds = Object.keys(EVENTS).filter(kind => settings[EVENTS[kind]]);
    const row = await tx('notification_outbox').where({ status: 'pending' }).whereIn('kind', enabledKinds).where('next_attempt_at', '<=', tx.fn.now()).orderBy('created_at').forUpdate().skipLocked().first();
    if (!row) return false;
    const contact = row.contact_id ? await tx('contacts').select('type', 'archived_at','is_demo').where({ id: row.contact_id }).first() : null;
    if(contact?.is_demo){await tx('notification_outbox').where({id:row.id}).update({status:'skipped'});return true;}
    if (row.kind !== 'donation' && (!contact || contact.archived_at)) { await tx('notification_outbox').where({ id: row.id }).update({ status: 'skipped' }); return true; }
    const labels = { lead: 'New lead', inquiry: 'New inquiry', donation: 'Donation received', assignment: 'Lead assignment changed' };
    const route = row.kind === 'donation' ? '/admin/donations' : `/admin/contacts/${row.contact_id}`;
    const text = `${labels[row.kind]}${contact ? ` (${contact.type})` : ''}. Review in the staff workspace: ${config.origin}${route}\nEvent reference: ${row.id}`;
    let error = null;
    try {
      const response = await fetcher(webhook(decrypt(settings.webhook_encrypted, connectionKey(config))), { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }), signal: AbortSignal.timeout(4000) });
      const result = (await response.text()).trim();
      if (!response.ok || result !== 'ok') error = `Slack delivery failed (HTTP ${response.status}). Check the private connection and channel permissions.`;
    } catch { error = 'Slack could not be reached. Check the private connection or retry later.'; }
    const attempts = row.attempts + 1;
    await tx('notification_outbox').where({ id: row.id }).update(error ? { attempts, status: attempts >= 5 ? 'failed' : 'pending', last_error: error, next_attempt_at: new Date(Date.now() + Math.min(3600000, 30000 * 2 ** attempts)) } : { attempts, status: 'sent', sent_at: tx.fn.now(), last_error: null });
    return true;
  });
}
function startWorker(db, config) {
  let active = null;
  const tick = () => {
    if (active) return;
    active = (async () => { for (let i = 0; i < 5; i++) if (!await deliverOne(db, config)) break; })().catch(() => console.error(JSON.stringify({ event: 'slack.worker_unavailable' }))).finally(() => { active = null; });
  };
  const timer = setInterval(tick, 15000); timer.unref(); tick();
  return async () => { clearInterval(timer); await active; };
}
module.exports = { TYPES, webhook, phoneNumber, fill, settingsPage, saveSettings, saveTemplate, drafts, enqueue, retry, deliverOne, startWorker };
