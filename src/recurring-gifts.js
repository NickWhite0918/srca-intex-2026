// Monthly gifts after the first one. A monthly gift is a Stripe subscription: Stripe charges the card every month
// by itself. Checkout records the first payment (src/donations.js); this module records the rest and tracks
// whether the subscription is still active, so staff can see monthly donors in the CRM.
// Webhook events (all signed, see src/donations.js verifyWebhook):
//   checkout.session.completed (subscription mode) → start tracking the subscription
//   invoice.paid (later months)                    → record that month's gift, mark active
//   customer.subscription.updated / .deleted       → active, payment issue (past_due) or canceled
// Every handler is idempotent: Stripe retries webhooks, and the same event can arrive twice.
const crypto = require('node:crypto');
const { enqueue } = require('./communications');
const { audit } = require('./security');

const SUBSCRIPTION = /^sub_[A-Za-z0-9]+$/;
const INVOICE = /^in_[A-Za-z0-9]+$/;
const money = cents => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const statusFrom = stripeStatus => stripeStatus === 'canceled' || stripeStatus === 'incomplete_expired' ? 'canceled' : ['past_due', 'unpaid'].includes(stripeStatus) ? 'past_due' : 'active';
// Newer Stripe API versions moved the subscription id onto invoice.parent.
const invoiceSubscription = invoice => invoice?.subscription || invoice?.parent?.subscription_details?.subscription || null;
const note = (tx, contactId, body) => contactId ? tx('contact_notes').insert({ id: crypto.randomUUID(), contact_id: contactId, author_id: null, body }) : null;

// Called after a subscription Checkout Session is recorded as a donation.
async function startFromCheckout(db, session, donation) {
  if (session?.mode !== 'subscription' || !SUBSCRIPTION.test(session.subscription || '') || !donation) return;
  await db('recurring_gifts').insert({ stripe_subscription_id: session.subscription, contact_id: donation.contact_id, amount_cents: donation.amount_cents,
    currency: donation.currency, livemode: donation.livemode, last_paid_at: donation.received_at }).onConflict('stripe_subscription_id').ignore();
}

// A later month was paid. The first invoice (billing_reason subscription_create) is the Checkout payment, already recorded.
async function recordInvoice(db, invoice) {
  const subscriptionId = invoiceSubscription(invoice);
  if (!INVOICE.test(invoice?.id || '') || !SUBSCRIPTION.test(subscriptionId || '') || invoice.billing_reason === 'subscription_create') return null;
  if (!Number.isInteger(invoice.amount_paid) || invoice.amount_paid <= 0) return null;
  return db.transaction(async tx => {
    let gift = await tx('recurring_gifts').where({ stripe_subscription_id: subscriptionId }).forUpdate().first();
    const email = typeof invoice.customer_email === 'string' ? invoice.customer_email.trim().toLowerCase().slice(0, 254) : null;
    if (!gift) {
      // A subscription that started before this tracking existed: match the donor by email.
      const contact = email ? await tx('contacts').where({ email }).first('id') : null;
      [gift] = await tx('recurring_gifts').insert({ stripe_subscription_id: subscriptionId, contact_id: contact?.id || null, amount_cents: invoice.amount_paid,
        currency: (invoice.currency || 'usd').toLowerCase(), livemode: Boolean(invoice.livemode) }).returning('*');
    }
    // Later months keep the purpose chosen at checkout (focus area), from the subscription's first gift.
    const first = await tx('donations').where({ stripe_reference: subscriptionId }).whereNotNull('designation').orderBy('received_at').first('designation');
    const [inserted] = await tx('donations').insert({ id: crypto.randomUUID(), stripe_session_id: invoice.id, stripe_reference: subscriptionId, frequency: 'monthly', designation: first?.designation || null,
      amount_cents: invoice.amount_paid, currency: (invoice.currency || gift.currency).toLowerCase(), donor_name: typeof invoice.customer_name === 'string' ? invoice.customer_name.slice(0, 120) : null,
      donor_email: email, contact_id: gift.contact_id, livemode: Boolean(invoice.livemode) }).onConflict('stripe_session_id').ignore().returning('*');
    if (!inserted) return tx('donations').where({ stripe_session_id: invoice.id }).first();
    await tx('recurring_gifts').where({ stripe_subscription_id: subscriptionId }).update({ status: 'active', last_paid_at: tx.fn.now(), canceled_at: null, updated_at: tx.fn.now() });
    await note(tx, gift.contact_id, `Monthly gift of ${money(inserted.amount_cents)} received through Stripe${inserted.livemode ? '' : ' (test mode)'}.`);
    await audit(tx, null, 'donation.received', 'donation', inserted.id, { frequency: 'monthly', amount_cents: inserted.amount_cents, livemode: inserted.livemode, renewal: true });
    await enqueue(tx, 'donation', inserted.id, gift.contact_id);
    return inserted;
  });
}

// The subscription changed: a failed charge (past_due), a recovery (active), or a cancellation.
async function updateSubscription(db, subscription, deleted = false) {
  if (!SUBSCRIPTION.test(subscription?.id || '')) return null;
  const status = deleted ? 'canceled' : statusFrom(subscription.status);
  return db.transaction(async tx => {
    const gift = await tx('recurring_gifts').where({ stripe_subscription_id: subscription.id }).forUpdate().first();
    if (!gift || gift.status === status) return gift || null;
    await tx('recurring_gifts').where({ stripe_subscription_id: subscription.id }).update({ status, canceled_at: status === 'canceled' ? tx.fn.now() : null, updated_at: tx.fn.now() });
    const what = { canceled: 'Monthly gift canceled in Stripe.', past_due: 'Monthly gift payment failed. Stripe will retry; check the donor\'s card details.', active: 'Monthly gift is active again.' }[status];
    await note(tx, gift.contact_id, `${what} (${money(gift.amount_cents)} a month)`);
    await audit(tx, null, 'donation.recurring_status', 'recurring_gift', null, { status, from: gift.status, livemode: gift.livemode });
    return { ...gift, status };
  });
}

// Recurring gifts per lead, for CRM tags and the lead page: the best current status wins (active > past_due > canceled).
async function forContacts(db, contactIds) {
  if (!contactIds.length) return {};
  const rows = await db('recurring_gifts').whereIn('contact_id', contactIds).select('contact_id', 'status', 'amount_cents', 'currency', 'started_at', 'last_paid_at', 'canceled_at', 'livemode');
  const rank = { active: 0, past_due: 1, canceled: 2 };
  const out = {};
  for (const row of rows.sort((a, b) => rank[a.status] - rank[b.status])) (out[row.contact_id] ||= []).push(row);
  return out;
}

module.exports = { startFromCheckout, recordInvoice, updateSubscription, forContacts, invoiceSubscription, statusFrom };
