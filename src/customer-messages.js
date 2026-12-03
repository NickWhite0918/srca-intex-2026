const crypto = require('node:crypto');
const access = require('./access');
const v = require('./validation');
const { encrypt, decrypt, audit } = require('./security');
const { fill } = require('./communications');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const phone = (value) => {
  const n = String(value || '').replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(n) ? n : '';
};
const phoneHash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const key = (config) =>
  Buffer.from(
    crypto.hkdfSync(
      'sha256',
      config.encryptionKey,
      Buffer.alloc(0),
      Buffer.from('srca-customer-messages-v1'),
      32,
    ),
  );
const version = (value) => {
  if (!/^[1-9]\d*$/.test(String(value))) throw fail('Refresh before saving.');
  return Number(value);
};
const ready = (s, channel) =>
  channel === 'email'
    ? Boolean(s.resend_key_encrypted && s.from_email && s.email_sender_verified)
    : Boolean(s.twilio_account_sid && s.twilio_auth_encrypted && s.twilio_service_sid && s.sms_optout_ready);
async function page(db, user) {
  if (!access.can(user, 'crm.contact')) return null;
  const s = await db('customer_message_settings').where({ id: 1 }).first();
  if (!s) return null; // Leave ordinary CRM available while setup is unavailable.
  const { resend_key_encrypted, twilio_auth_encrypted, ...settings } = s;
  return {
    ...settings,
    emailReady: ready(s, 'email'),
    smsReady: ready(s, 'sms'),
    resendSaved: Boolean(resend_key_encrypted),
    twilioSaved: Boolean(twilio_auth_encrypted),
  };
}
async function saveSettings(db, actor, input, config) {
  return db.transaction(async (tx) => {
    const user = await access.current(tx, actor);
    if (user.role !== 'admin')
      throw fail('Only Admin can connect senders or change automatic-message defaults.', 403);
    const old = await tx('customer_message_settings').where({ id: 1 }).forUpdate().first();
    if (!old) throw fail('Automatic-message settings are not initialized.', 503);
    if (old.version !== version(input.version))
      throw fail('Someone changed these settings. Refresh and review them.', 409);
    const values = {};
    for (const name of [
      'email_enabled',
      'sms_enabled',
      'on_inquiry',
      'on_donation',
      'on_staff_inquiry',
      'on_staff_assignment',
      'email_sender_verified',
      'sms_optout_ready',
    ])
      values[name] = input[name] === 'yes';
    values.from_name = v.text(input.from_name || 'SRCA', 'sender name', 100).replace(/[<>\r\n]/g, '');
    for (const name of ['from_email', 'reply_to']) {
      values[name] = v.text(input[name] || '', name, 254, false);
      if (values[name] && !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(values[name]))
        throw fail('Use a valid sender/reply email address.');
    }
    for (const [name, max] of [
      ['email_daily_limit', 1000],
      ['sms_daily_limit', 100],
    ]) {
      const n = Number(input[name]);
      if (!Number.isInteger(n) || n < 1 || n > max)
        throw fail(`Choose a daily ${name.startsWith('email') ? 'email' : 'SMS'} cap between 1 and ${max}.`);
      values[name] = n;
    }
    const resend = String(input.resend_key || '').trim();
    if (resend) {
      if (!/^re_[A-Za-z0-9_-]{10,250}$/.test(resend)) throw fail('Use a Resend API key.');
      values.resend_key_encrypted = encrypt(resend, key(config));
    }
    const auth = String(input.twilio_auth_token || '').trim();
    if (auth) {
      if (!/^[a-fA-F0-9]{32}$/.test(auth)) throw fail('Use the Twilio account Auth Token.');
      values.twilio_auth_encrypted = encrypt(auth, key(config));
    }
    values.twilio_account_sid = v.text(input.twilio_account_sid || '', 'Twilio account SID', 34, false);
    values.twilio_service_sid = v.text(
      input.twilio_service_sid || '',
      'Twilio Messaging Service SID',
      34,
      false,
    );
    if (values.twilio_account_sid && !/^AC[a-fA-F0-9]{32}$/.test(values.twilio_account_sid))
      throw fail('Use a Twilio Account SID beginning AC.');
    if (values.twilio_service_sid && !/^MG[a-fA-F0-9]{32}$/.test(values.twilio_service_sid))
      throw fail('Use a Twilio Messaging Service SID beginning MG.');
    if (input.disconnect_email === 'yes') {
      values.resend_key_encrypted = null;
      values.email_enabled = false;
      values.email_sender_verified = false;
    }
    if (input.disconnect_sms === 'yes') {
      values.twilio_auth_encrypted = null;
      values.sms_enabled = false;
      values.sms_optout_ready = false;
    }
    const combined = { ...old, ...values };
    if (values.email_enabled && !ready(combined, 'email'))
      throw fail(
        'Save a Resend key, verified sender and sender-verification confirmation before enabling email.',
      );
    if (values.sms_enabled && !ready(combined, 'sms'))
      throw fail('Connect Twilio and confirm Messaging Service opt-out setup before enabling texts.');
    await tx('customer_message_settings')
      .where({ id: 1 })
      .update({ ...values, version: old.version + 1, updated_by: actor.id, updated_at: tx.fn.now() });
    for (const channel of ['email', 'sms'])
      if (!values[channel + '_enabled'])
        await tx('customer_message_outbox')
          .where({ channel, status: 'pending' })
          .update({
            status: 'skipped',
            last_error: 'Sending turned off. Future events only when re-enabled.',
          });
    for (const kind of ['inquiry', 'donation', 'staff_inquiry', 'staff_assignment'])
      if (!values['on_' + kind])
        await tx('customer_message_outbox')
          .where({ kind, status: 'pending' })
          .update({ status: 'skipped', last_error: 'This event type was turned off.' });
    await audit(tx, actor.id, 'messages.settings_changed', 'customer_message_settings', null, {
      email_enabled: values.email_enabled,
      sms_enabled: values.sms_enabled,
      credentials_changed: Boolean(
        resend || auth || input.disconnect_email === 'yes' || input.disconnect_sms === 'yes',
      ),
    });
  });
}
async function preferences(db, actor, id, input) {
  return db.transaction(async (tx) => {
    const user = await access.current(tx, actor),
      contact = await access.contactAccess(tx, user, id, true, 'crm.contact');
    if(contact.is_demo)throw fail('Automatic messages are unavailable for fictional demo relationships.');
    if (contact.archived_at) throw fail('Restore this lead before changing automatic messages.');
    if (contact.version !== version(input.version))
      throw fail('This lead changed. Refresh before saving.', 409);
    const values = {
      auto_email_enabled: input.auto_email_enabled === 'yes',
      auto_sms_enabled: input.auto_sms_enabled === 'yes',
      version: contact.version + 1,
      updated_at: tx.fn.now(),
    };
    if (input.sms_consent === 'yes') {
      const n = phone(contact.phone);
      if (!n) throw fail('Save a phone number with its +country code before recording SMS consent.');
      values.sms_consent_at = tx.fn.now();
      values.sms_consent_phone = n;
    }
    await tx('contacts').where({ id }).update(values);
    for (const channel of ['email', 'sms'])
      if (!values['auto_' + channel + '_enabled'])
        await tx('customer_message_outbox')
          .where({ contact_id: id, channel, status: 'pending' })
          .whereIn('kind', ['inquiry', 'donation'])
          .update({ status: 'skipped', last_error: 'Automatic messages paused for this lead.' });
    await audit(tx, actor.id, 'messages.lead_preferences_changed', 'contact', id, {
      email: values.auto_email_enabled,
      sms: values.auto_sms_enabled,
      sms_consent_recorded: input.sms_consent === 'yes',
    });
  });
}
async function enqueue(tx, kind, id, contactId) {
  if(await tx('contacts').where({id:contactId,is_demo:true}).first())return;
  const s = await tx('customer_message_settings').where({ id: 1 }).first();
  if (!s || !['inquiry', 'donation'].includes(kind) || !s['on_' + kind]) return;
  // No retrospective scan: only events arriving while an enabled channel is ready are queued.
  for (const channel of ['email', 'sms'])
    if (s[channel + '_enabled'] && ready(s, channel))
      await tx('customer_message_outbox')
        .insert({
          id: crypto.randomUUID(),
          kind,
          entity_id: id,
          contact_id: contactId,
          channel,
          event_key: `${kind}:${id}:${channel}`,
        })
        .onConflict('event_key')
        .ignore();
}
async function enqueueStaff(tx, kind, id, contactId, ownerId, actorId, version = 1) {
  if(await tx('contacts').where({id:contactId,is_demo:true}).first())return;
  if (!ownerId || ownerId === actorId) return;
  const s = await tx('customer_message_settings').where({ id: 1 }).first();
  if (!s?.email_enabled || !s['on_' + kind] || !ready(s, 'email')) return;
  await tx('customer_message_outbox')
    .insert({
      id: crypto.randomUUID(),
      kind,
      entity_id: id,
      contact_id: contactId,
      staff_id: ownerId,
      channel: 'email',
      event_key: kind + ':' + id + ':' + version + ':' + ownerId,
    })
    .onConflict('event_key')
    .ignore();
}
async function source(tx, row, contact) {
  if (row.kind.startsWith('staff_')) {
    if (!row.staff_id || contact.owner_id !== row.staff_id) return null;
    const owner = await tx('staff_users').where({ id: row.staff_id, active: true }).first();
    if (!owner || !access.can(await access.load(tx, owner), 'crm.contact')) return null;
    return { name: owner.display_name, email: owner.email, type: contact.type, notice: row.kind };
  }
  if (row.kind === 'inquiry') {
    const i = await tx('inquiries').where({ id: row.entity_id, contact_id: contact.id }).first();
    if (!i || !i.consented_at) return null;
    return {
      name: i.sender_name || contact.display_name,
      email: i.sender_email,
      phone: i.sender_phone,
      type: i.inquiry_type,
    };
  }
  const d = await tx('donations').where({ id: row.entity_id, contact_id: contact.id }).first();
  // Stripe sandbox gifts must never trigger real customer messages.
  if (!d || !d.livemode) return null;
  return {
    name: d.donor_name || contact.display_name,
    email: d.donor_email,
    phone: contact.phone,
    type: 'donation',
  };
}
async function claim(db, config) {
  return db.transaction(async (tx) => {
    await tx.raw('SELECT pg_advisory_xact_lock(20261203,3)');
    // A lost SMS response or crashed worker needs provider reconciliation, never blind resending.
    await tx('customer_message_outbox')
      .where({ status: 'sending' })
      .where('processing_at', '<', new Date(Date.now() - 10 * 60000))
      .update({
        status: 'unknown',
        last_error: 'Delivery outcome unknown. Check the provider before contacting this person again.',
      });
    const s = await tx('customer_message_settings').where({ id: 1 }).first();
    if (!s) return null;
    const channels = ['email', 'sms'].filter((c) => s[c + '_enabled'] && ready(s, c));
    if (!channels.length) return null;
    const row = await tx('customer_message_outbox')
      .where({ status: 'pending' })
      .whereIn('channel', channels)
      .where('next_attempt_at', '<=', tx.fn.now())
      .orderBy('created_at')
      .forUpdate()
      .skipLocked()
      .first();
    if (!row) return null;
    if (Date.now() - new Date(row.created_at) > 23 * 3600000) {
      await tx('customer_message_outbox')
        .where({ id: row.id })
        .update({
          status: row.payload_encrypted ? 'unknown' : 'skipped',
          last_error: 'Reply window expired; check any prior provider attempt. No delayed catch-up message.',
        });
      return { skip: true };
    }
    const c = await tx('contacts').where({ id: row.contact_id }).first(),
      data =
        c &&
        !c.archived_at && !c.is_demo &&
        s['on_' + row.kind] &&
        (row.kind.startsWith('staff_') || c['auto_' + row.channel + '_enabled'])
          ? await source(tx, row, c)
          : null;
    const recipient = data && (row.channel === 'email' ? data.email : phone(data.phone));
    const suppressed =
      row.channel === 'sms' &&
      recipient &&
      (await tx('message_suppressions')
        .where({ phone_hash: phoneHash(recipient) })
        .first());
    if (
      !recipient ||
      suppressed ||
      (row.channel === 'sms' &&
        (!c.sms_consent_at || c.sms_consent_phone !== recipient || c.sms_opted_out_at))
    ) {
      await tx('customer_message_outbox')
        .where({ id: row.id })
        .update({
          status: 'skipped',
          last_error: 'Paused, unavailable recipient, test donation, or missing/withdrawn SMS consent.',
        });
      return { skip: true };
    }
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    const count = await tx('customer_message_outbox')
      .where({ channel: row.channel })
      .whereNot('id', row.id)
      .where('processing_at', '>=', day)
      .count('* as n')
      .first();
    if (Number(count.n) >= s[row.channel + '_daily_limit']) {
      const tomorrow = new Date(day);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      await tx('customer_message_outbox').where({ id: row.id }).update({ next_attempt_at: tomorrow });
      return { skip: true };
    }
    let payload;
    if (row.payload_encrypted) payload = JSON.parse(decrypt(row.payload_encrypted, key(config)));
    else if (data.notice) {
      const what =
        data.notice === 'staff_assignment'
          ? 'A lead was assigned to you.'
          : 'A new inquiry arrived for one of your leads.';
      payload = {
        from: s.from_name + ' <' + s.from_email + '>',
        to: [recipient],
        subject: what + ' (SRCA)',
        text:
          'Hello ' +
          data.name +
          ',\n\n' +
          what +
          ' Sign in to read it and follow up:\n' +
          config.origin +
          '/admin/contacts/' +
          c.id +
          '\n\nThis notice contains no lead details.',
        ...(s.reply_to ? { reply_to: s.reply_to } : {}),
      };
    } else {
      const template = await tx('message_templates').where({ type: data.type }).first(),
        shared = await tx('communication_settings').where({ id: 1 }).first();
      const owner = c.owner_id
        ? await tx('staff_users').where({ id: c.owner_id }).first('display_name')
        : null;
      if (!template) {
        await tx('customer_message_outbox')
          .where({ id: row.id })
          .update({ status: 'failed', last_error: 'Message template unavailable.' });
        return { skip: true };
      }
      const fields = {
        name: data.name,
        organization: c.organization || 'your organization',
        owner_name: owner?.display_name || 'The SRCA team',
        signature: shared?.signature || 'Solomon Rise & Care Association',
        lead_type: c.type,
      };
      payload =
        row.channel === 'email'
          ? {
              from: `${s.from_name} <${s.from_email}>`,
              to: [recipient],
              subject: fill(template.subject, fields).replace(/[\r\n]/g, ' '),
              text: fill(template.email_body, fields),
              ...(s.reply_to ? { reply_to: s.reply_to } : {}),
            }
          : {
              to: recipient,
              body: fill(template.sms_body, fields) + '\nReply STOP to opt out.',
              service: s.twilio_service_sid,
            };
    }
    // Consent/recipient changes invalidate a frozen retry payload rather than contacting an old address.
    if ((row.channel === 'email' ? payload.to[0] : payload.to) !== recipient) {
      await tx('customer_message_outbox')
        .where({ id: row.id })
        .update({ status: 'skipped', last_error: 'Recipient changed before delivery.' });
      return { skip: true };
    }
    if (
      row.payload_encrypted &&
      (row.channel === 'email'
        ? payload.from !== `${s.from_name} <${s.from_email}>`
        : payload.service !== s.twilio_service_sid)
    ) {
      await tx('customer_message_outbox')
        .where({ id: row.id })
        .update({
          status: 'unknown',
          last_error: 'Sender changed during a retry. Check the provider; no automatic resend.',
        });
      return { skip: true };
    }
    await tx('customer_message_outbox')
      .where({ id: row.id })
      .update({
        status: 'sending',
        processing_at: tx.fn.now(),
        attempts: row.attempts + 1,
        payload_encrypted: row.payload_encrypted || encrypt(JSON.stringify(payload), key(config)),
      });
    return { row, s, payload };
  });
}
async function deliverOne(db, config, fetcher = globalThis.fetch) {
  const work = await claim(db, config);
  if (!work) return false;
  if (work.skip) return true;
  const { row, s, payload } = work;
  let outcome;
  try {
    let response;
    if (row.channel === 'email')
      response = await fetcher('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: 'Bearer ' + decrypt(s.resend_key_encrypted, key(config)),
          'Content-Type': 'application/json',
          'Idempotency-Key': 'srca/' + row.id,
        },
        body: JSON.stringify(payload),
      });
    else
      response = await fetcher(
        `https://api.twilio.com/2010-04-01/Accounts/${s.twilio_account_sid}/Messages.json`,
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: {
            Authorization:
              'Basic ' +
              Buffer.from(
                s.twilio_account_sid + ':' + decrypt(s.twilio_auth_encrypted, key(config)),
              ).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            To: payload.to,
            Body: payload.body,
            MessagingServiceSid: payload.service,
            StatusCallback: config.origin + '/messages/twilio/status',
          }).toString(),
        },
      );
    const result = await response.json().catch(() => ({}));
    const providerId = row.channel === 'email' ? result.id : result.sid;
    if (response.ok && typeof providerId === 'string' && providerId.length < 100)
      outcome = { status: 'accepted', provider_id: providerId, accepted_at: new Date(), last_error: null };
    else if (row.channel === 'sms' && Number(result.code) === 21610) {
      await suppress(db, payload.to);
      outcome = { status: 'skipped', last_error: 'Recipient opted out of texts.' };
    } else if (
      row.channel === 'email' &&
      (response.status === 429 || response.status >= 500) &&
      row.attempts < 2
    )
      outcome = {
        status: 'pending',
        next_attempt_at: new Date(Date.now() + 60000 * (row.attempts + 1)),
        last_error: 'Email provider busy; a bounded retry is queued.',
      };
    else
      outcome = {
        status: response.status >= 500 || response.ok ? 'unknown' : 'failed',
        last_error: `${row.channel === 'email' ? 'Resend' : 'Twilio'} did not confirm acceptance (HTTP ${response.status}). Check sender setup and provider logs.`,
      };
  } catch {
    outcome =
      row.channel === 'email' && row.attempts < 2
        ? {
            status: 'pending',
            next_attempt_at: new Date(Date.now() + 60000 * (row.attempts + 1)),
            last_error: 'Email response unavailable; retry uses the same idempotency key.',
          }
        : {
            status: 'unknown',
            last_error: 'No reliable provider response. Check provider logs; no blind resend.',
          };
  }
  await db.transaction(async (tx) => {
    await tx('customer_message_outbox').where({ id: row.id, status: 'sending' }).update(outcome);
    await audit(tx, null, 'messages.provider_attempt', 'customer_message', row.id, {
      channel: row.channel,
      status: outcome.status,
    });
  });
  return true;
}
async function suppress(db, n) {
  await db.transaction(async (tx) => {
    await tx('message_suppressions')
      .insert({ phone_hash: phoneHash(n) })
      .onConflict('phone_hash')
      .ignore();
    await tx('contacts').where({ sms_consent_phone: n }).update({ sms_opted_out_at: tx.fn.now() });
    await audit(tx, null, 'messages.sms_opted_out', 'customer_message', null);
  });
}
async function twilioWebhook(db, config, route, body, signature) {
  const s = await db('customer_message_settings').where({ id: 1 }).first();
  if (!s?.twilio_auth_encrypted || body.AccountSid !== s.twilio_account_sid) return false;
  if (Object.values(body).some((value) => typeof value !== 'string')) return false;
  const signed =
    config.origin +
    route +
    Object.keys(body)
      .sort()
      .map((k) => k + body[k])
      .join('');
  const expected = crypto
    .createHmac('sha1', decrypt(s.twilio_auth_encrypted, key(config)))
    .update(signed)
    .digest('base64');
  if (
    typeof signature !== 'string' ||
    Buffer.byteLength(signature) !== Buffer.byteLength(expected) ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  )
    return false;
  if (route.endsWith('/inbound')) {
    if (!/^SM[0-9a-fA-F]{32}$/.test(body.MessageSid || '')) return false;
    return db.transaction(async (tx) => {
      const receipt = await tx('customer_message_callbacks')
        .insert({ message_sid: body.MessageSid })
        .onConflict('message_sid')
        .ignore()
        .returning('message_sid');
      if (!receipt.length) return true;
      const n = phone(body.From),
        kind = String(body.OptOutType || body.Body || '')
          .trim()
          .toUpperCase();
      if (n && ['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT'].includes(kind))
        await suppress(tx, n);
      if (n && kind === 'START') {
        await tx('message_suppressions')
          .where({ phone_hash: phoneHash(n) })
          .delete();
        await tx('contacts').where({ sms_consent_phone: n }).update({ sms_opted_out_at: null });
        await audit(tx, null, 'messages.sms_opt_in_resumed', 'customer_message', null);
      }
      return true;
    });
  } else if (/^SM[0-9a-fA-F]{32}$/.test(body.MessageSid || '')) {
    const status = { delivered: 'delivered', failed: 'failed', undelivered: 'failed' }[body.MessageStatus];
    if (status)
      await db('customer_message_outbox')
        .where({ channel: 'sms', provider_id: body.MessageSid })
        .whereIn('status', ['accepted', 'unknown'])
        .update({
          status,
          last_error: status === 'failed' ? 'Twilio reported failed delivery. Check provider logs.' : null,
        });
  }
  return true;
}
function startWorker(db, config) {
  let active;
  const tick = () => {
    if (active) return;
    active = (async () => {
      for (let n = 0; n < 5; n++) if (!(await deliverOne(db, config))) break;
    })()
      .catch(() => console.error(JSON.stringify({ event: 'messages.worker_unavailable' })))
      .finally(() => {
        active = null;
      });
  };
  const timer = setInterval(tick, 15000);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    await active;
  };
}
module.exports = {
  senderKey: key,
  emailReady: ready,
  phone,
  ready,
  page,
  saveSettings,
  preferences,
  enqueue,
  enqueueStaff,
  deliverOne,
  twilioWebhook,
  startWorker,
};
