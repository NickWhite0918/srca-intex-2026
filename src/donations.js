// Online donations with Stripe Checkout (an external API that uses a secret key).
//
// How it works:
// 1. The home page's Give box posts to /donate. The server creates a Stripe Checkout Session (one-time or
//    monthly) and redirects the visitor to Stripe's hosted payment page. Card details go straight to Stripe
//    and never touch this server.
// 2. Stripe sends the visitor back to /donate/thank-you?session_id=… . The server asks Stripe for that
//    session (it never trusts the URL) and records the gift if Stripe says it is paid.
// 3. Stripe also calls the signed webhook /stripe/webhook. Its signature is checked with the webhook secret,
//    and checkout.session.completed records the gift too. Recording is idempotent (unique session id), so
//    whichever arrives first wins and the other changes nothing.
// Each gift adds or updates a donor in the CRM, with a note, and an audit event.
//
// Keys: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET come from the environment (Secrets Manager on AWS,
// .env locally) and are never sent to the browser, logged or committed. A test key (sk_test_…) runs Stripe in
// test mode: no real money moves, and the page says so. Without a key, the Give box keeps its earlier
// behavior (a prefilled donor inquiry). We call Stripe's REST API with Node's built-in fetch, so no extra
// package is needed.
const crypto = require('node:crypto');
const { enqueue } = require('./communications');
const { audit } = require('./security');
const { fail } = require('./services');

const API = 'https://api.stripe.com/v1';
const TIMEOUT_MS = 8000;
const MIN_USD = 1, MAX_USD = 1000000;
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;
// Focus areas a general gift can be given to. Saved as the gift's purpose (designation) with this prefix, so
// staff pages can tell a focus-area gift from a sponsorship.
const FOCUS_AREAS = { education: 'Education', 'basic-needs': 'Clean water & shelter', 'job-creation': 'Job creation' };
const FOCUS_PREFIX = 'Focus area: ';

// Reads the Give box (amount 25/50/100/250 or other_amount, frequency once/monthly) into a bounded gift.
// A sponsorship (body.sponsor = an option id from content.sponsorships) is a one-time gift of exactly the
// published amount: the price comes from the server's content, never from the form.
function readGift(body = {}, content = null) {
  if (body.sponsor !== undefined) {
    const option = content?.sponsorships?.options?.find(o => o.id === body.sponsor);
    const amount = Number.parseInt(option?.amount, 10);
    if (!option || !Number.isFinite(amount) || amount < MIN_USD || amount > MAX_USD) return null;
    return { amount, frequency: 'once', sponsor: { id: option.id, title: option.title.slice(0, 120) } };
  }
  const amount = Number.parseInt(body.amount === 'other' ? body.other_amount : body.amount, 10);
  if (!Number.isFinite(amount) || amount < MIN_USD || amount > MAX_USD) return null;
  // `from` only chooses where Stripe sends someone who cancels: back to the page they gave from.
  // `focus` is the optional "Where should your gift go?" choice: a focus area, or blank for where it's needed most.
  const name = FOCUS_AREAS[body.focus];
  return { amount, frequency: body.frequency === 'monthly' ? 'monthly' : 'once', from: body.from === 'get-involved' ? 'get-involved' : 'home',
    ...(name ? { focus: { id: body.focus, title: `${FOCUS_PREFIX}${name}` } } : {}) };
}

// Stripe's form encoding for nested parameters: { a: { b: 1 } } -> a[b]=1.
function encode(params, prefix = '', out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === 'object') encode(value, name, out);
    else out.append(name, String(value));
  }
  return out;
}

function createStripe({ secretKey = '', webhookSecret = '', fetch = globalThis.fetch, now = () => Date.now() } = {}) {
  // Stripe keys start sk_/rk_ then test_/live_; newer keys also contain underscores.
  const enabled = /^(sk|rk)_(test|live)_[A-Za-z0-9_]+$/.test(secretKey);
  const testMode = enabled && /_test_/.test(secretKey);

  async function call(method, path, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(`${API}${path}`, {
        method, signal: controller.signal,
        headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/x-www-form-urlencoded', ...(method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {}) },
        body: params ? encode(params).toString() : undefined,
      });
      const data = await response.json().catch(() => ({}));
      // Stripe's error messages can include request details, so only the type is kept for the log.
      if (!response.ok) throw Object.assign(new Error('Stripe request failed.'), { stripeType: data?.error?.type || `http_${response.status}` });
      return data;
    } catch (error) {
      if (error.stripeType) throw error;
      throw Object.assign(new Error('Stripe request failed.'), { stripeType: error.name === 'AbortError' ? 'timeout' : 'network' });
    } finally { clearTimeout(timer); }
  }

  return {
    enabled, testMode,
    createCheckout({ gift, origin }) {
      const monthly = gift.frequency === 'monthly';
      return call('POST', '/checkout/sessions', {
        mode: monthly ? 'subscription' : 'payment',
        submit_type: monthly ? undefined : 'donate',
        line_items: { 0: { quantity: 1, price_data: { currency: 'usd', unit_amount: gift.amount * 100, product_data: { name: gift.sponsor ? `Sponsorship: ${gift.sponsor.title} (Solomon Rise & Care Association)` : `${monthly ? 'Monthly gift' : 'Gift'} to Solomon Rise & Care Association${gift.focus ? ` (${gift.focus.title.slice(FOCUS_PREFIX.length)})` : ''}` }, recurring: monthly ? { interval: 'month' } : undefined } } },
        billing_address_collection: 'auto',
        success_url: `${origin}/donate/thank-you?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: gift.sponsor ? `${origin}/get-involved?gift=sponsor-cancelled#sponsor` : gift.from === 'get-involved' ? `${origin}/get-involved?gift=cancelled#give` : `${origin}/?gift=cancelled#give`,
        metadata: gift.sponsor ? { frequency: gift.frequency, source: 'sponsorship', sponsor: gift.sponsor.id, designation: gift.sponsor.title } : { frequency: gift.frequency, source: gift.from === 'get-involved' ? 'get-involved-give-box' : 'home-give-box', ...(gift.focus ? { focus: gift.focus.id, designation: gift.focus.title } : {}) },
      });
    },
    getCheckout(id) {
      if (!SESSION_ID.test(id || '')) throw fail('That gift could not be found.', 404);
      return call('GET', `/checkout/sessions/${id}`);
    },
    // Verifies a webhook's Stripe-Signature header (HMAC-SHA256 of "timestamp.body", 5-minute tolerance).
    verifyWebhook(rawBody, header) {
      if (!webhookSecret || typeof header !== 'string' || !Buffer.isBuffer(rawBody)) return null;
      const parts = Object.fromEntries(header.split(',').map(part => part.split('=')).filter(([k]) => k === 't'));
      const signatures = header.split(',').filter(part => part.startsWith('v1=')).map(part => part.slice(3));
      const timestamp = Number(parts.t);
      if (!Number.isFinite(timestamp) || Math.abs(now() / 1000 - timestamp) > 300 || !signatures.length) return null;
      const expected = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody.toString('utf8')}`).digest('hex');
      const valid = signatures.some(sig => sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
      if (!valid) return null;
      try { return JSON.parse(rawBody.toString('utf8')); } catch { return null; }
    },
  };
}

// Records a completed, paid Checkout Session once. Returns the donation row (new or existing), or null if the
// session is not paid yet. Bank debits (ACH) complete Checkout as "unpaid" and clear days later; those gifts are
// recorded when Stripe sends checkout.session.async_payment_succeeded, for one-time and monthly gifts alike.
// "no_payment_required" covers a subscription whose first charge is not due at checkout.
async function recordDonation(db, session) {
  if (!SESSION_ID.test(session?.id || '')) return null;
  const paid = session.status === 'complete' && ['paid', 'no_payment_required'].includes(session.payment_status);
  if (!paid || !Number.isInteger(session.amount_total) || session.amount_total <= 0) return null;
  const existing = await db('donations').where({ stripe_session_id: session.id }).first();
  if (existing) { await startRecurring(db, session, existing); return existing; }
  const email = typeof session.customer_details?.email === 'string' ? session.customer_details.email.trim().toLowerCase().slice(0, 254) : null;
  const name = typeof session.customer_details?.name === 'string' ? session.customer_details.name.trim().slice(0, 120) : null;
  const frequency = session.mode === 'subscription' ? 'monthly' : 'once';
  const amount = `$${(session.amount_total / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  const donation = await db.transaction(async tx => {
    // Claim the session first: if the webhook and the thank-you page arrive together, only one inserts the
    // gift, and only that one writes the CRM note and audit event.
    const row = { id: crypto.randomUUID(), stripe_session_id: session.id, stripe_reference: session.subscription || session.payment_intent || null, frequency, amount_cents: session.amount_total, currency: (session.currency || 'usd').toLowerCase(), donor_name: name, donor_email: email, livemode: Boolean(session.livemode) , designation: typeof session.metadata?.designation === 'string' && session.metadata.designation.trim() ? session.metadata.designation.trim().slice(0, 120) : null };
    const [inserted] = await tx('donations').insert(row).onConflict('stripe_session_id').ignore().returning('*');
    if (!inserted) return tx('donations').where({ stripe_session_id: session.id }).first();
    const matchingEmail=email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?email:null;
    const newLead={id:crypto.randomUUID(),email:matchingEmail,display_name:name||matchingEmail||'Online donor',country:session.customer_details?.address?.country||'Not given',type:'donor',status:'New'};
    const created=matchingEmail?await tx('contacts').insert(newLead).onConflict('email').ignore().returning('id'):await tx('contacts').insert(newLead).returning('id');
    const contact=matchingEmail?await tx('contacts').where({email:matchingEmail}).forUpdate().first():await tx('contacts').where({id:created[0].id}).first();
    if(!created.length)await tx('contacts').where({id:contact.id}).update({...(contact.archived_at?{archived_at:null,archived_by:null,status:'New'}:{}),version:tx.raw('version+1'),updated_at:tx.fn.now()});
    await tx('contact_notes').insert({id:crypto.randomUUID(),contact_id:contact.id,author_id:null,body:'Gave '+amount+(frequency==='monthly'?' monthly':' (one time)')+(inserted.designation?(inserted.designation.startsWith(FOCUS_PREFIX)?' for '+inserted.designation.slice(FOCUS_PREFIX.length):' to sponsor: '+inserted.designation):'')+' online through Stripe'+(session.livemode?'':' (test mode, no real money)')+'.'});
    await tx('donations').where({id:inserted.id}).update({contact_id:contact.id});inserted.contact_id=contact.id;
    if(created.length)await enqueue(tx,'lead',contact.id,contact.id);
    await audit(tx, null, 'donation.received', 'donation', inserted.id, { frequency, amount_cents: inserted.amount_cents, livemode: inserted.livemode, designation: inserted.designation });
    await enqueue(tx, 'donation', inserted.id, inserted.contact_id);
    await require('./customer-messages').enqueue(tx,'donation',inserted.id,inserted.contact_id);
    return inserted;
  });
  await startRecurring(db, session, donation);
  return donation;
}
// A monthly gift starts tracking its Stripe subscription, so later months and cancellations are recorded (src/recurring-gifts.js).
const startRecurring = (db, session, donation) => require('./recurring-gifts').startFromCheckout(db, session, donation);

module.exports = { createStripe, readGift, recordDonation, SESSION_ID, FOCUS_AREAS, FOCUS_PREFIX };
