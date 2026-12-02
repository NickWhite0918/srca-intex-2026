# Online donations (Stripe)

The home page's Give box takes one-time and monthly gifts through [Stripe Checkout](https://docs.stripe.com/payments/checkout). Code: `src/donations.js` (Stripe calls, webhook signature, recording), the `/donate` routes in `src/routes/public.js`, the webhook in `src/app.js`, and staff `/admin/donations`.

## Flow

1. **Give box:** the visitor picks an amount ($25, $50, $100, $250 or any amount from $1 to $1,000,000) and one time or monthly. The form posts to `/donate`, with CSRF and a rate limit of 10 per 15 minutes.
2. **Checkout Session:** the server creates the session with Stripe's REST API.
   - It uses `payment` mode with `submit_type=donate` for one-time gifts, and `subscription` mode with a monthly price for monthly gifts.
   - The visitor is sent to Stripe's hosted page. **Card details go to Stripe and never reach SRCA's servers.**
3. **Thank-you page:** Stripe returns the visitor to `/donate/thank-you?session_id=…`. The server fetches that session from Stripe (it never trusts the URL) and records the gift if Stripe says it is complete and paid.
4. **Webhook:** Stripe also calls `POST /stripe/webhook`.
   - The route is registered before the body parser and session/CSRF checks, because Stripe signs the raw body.
   - The `Stripe-Signature` header is checked with HMAC-SHA256 and the webhook secret, with a 5-minute tolerance. Invalid or old signatures get 400.
   - `checkout.session.completed` and `checkout.session.async_payment_succeeded` record the gift.
5. **Recording happens once:** the gift is stored with a unique session id. Whether the thank-you page or the webhook arrives first, the gift, CRM note and audit event are written exactly once.
6. **CRM and audit:** each gift adds the donor to the CRM, or keeps an existing contact as they are, with type donor. It adds a note such as "Gave $50 (one time) online through Stripe (test mode, no real money)" and an audit event `donation.received`.
7. **Cancelled checkout:** the visitor returns to the Give box with "No gift was made".
8. **No key, or Stripe unavailable:** the Give box falls back to the prefilled donor inquiry form, as before, so nobody hits a dead end.

## Keys and modes

| Variable | Where | Notes |
|---|---|---|
| `STRIPE_SECRET_KEY` | `.env` locally (git-ignored); Secrets Manager → Elastic Beanstalk environment on AWS | `sk_test_…` runs test mode, and the page shows a yellow test-mode note with the test card. `sk_live_…` takes real money and must belong to **SRCA's own Stripe account**. A restricted key (`rk_…`) with Checkout Sessions write and read access is preferred in production. |
| `STRIPE_WEBHOOK_SECRET` | Same | `whsec_…` from the webhook endpoint in the Stripe dashboard (endpoint URL `https://<site>/stripe/webhook`, events `checkout.session.completed` and `checkout.session.async_payment_succeeded`). Optional locally: the thank-you page records gifts without it. |

Keys are never sent to the browser, logged or committed. Stripe error messages aren't logged; only the error type is (`stripe.checkout_failed`, `stripe.confirm_failed`, `stripe.webhook_failed`). The Content Security Policy allows forms to go only to this site and `https://checkout.stripe.com`. No npm package was added: the integration uses Stripe's REST API with Node's built-in `fetch` and an 8-second timeout.

**Before real money:**
- SRCA creates and owns the Stripe account, completes Stripe's business verification, and connects SRCA's bank account.
- Then swap in SRCA's live keys and create the live webhook.
- SRCA should decide how donors cancel monthly gifts: by contacting staff today, or a Stripe customer portal later.

## Data dictionary

Additive migration `202612010004_donations.js` creates `donations`:

| Fields | Meaning / constraints |
|---|---|
| id | UUID primary key |
| stripe_session_id | Unique Checkout Session id (`cs_test_…` or `cs_live_…`) |
| stripe_reference | Stripe PaymentIntent (one time) or Subscription (monthly) id |
| frequency | `once` or `monthly` |
| amount_cents, currency | Positive amount in cents; three-letter lowercase currency (`usd`) |
| donor_name, donor_email | From Stripe's checkout (email normalized to lowercase); no card data is ever stored |
| contact_id | The CRM contact (contacts.id); set to empty if that contact is permanently deleted |
| livemode | false for test-mode gifts (shown as "Test" and counted separately) |
| received_at | When the gift was recorded |

Index: received_at descending.

## Staff

- `/admin/donations` (all staff roles) lists the latest 200 gifts, with totals for real gifts, monthly gifts started, and test-mode gifts kept separately.
- The dashboard shows online gifts from the last 30 days.

## Verification

- **Automated:** `test/integration.test.js` ("Stripe donations: …") runs against a fake Stripe API and covers:
  - the no-key fallback
  - CSRF and amount checks
  - the exact Checkout Session parameters (subscription mode, amount, monthly interval, success URL, secret-key header, idempotency key)
  - Stripe failure falling back to the donor form
  - the confirmed thank-you page
  - unpaid and unknown sessions being ignored
  - bad and expired webhook signatures rejected
  - a valid webhook recorded, and a replay recording nothing new
  - the CRM donor and note, audit events, and the staff list and dashboard
- **Manual (December 1, 2026, local dev server, Jackson's Stripe sandbox key):** a $50 one-time gift with test card 4242 4242 4242 4242 went through Stripe's hosted checkout and returned to "Thank you for your gift". The database then had one test-mode donation of 5,000 cents, a donor CRM contact with the Stripe note, and one `donation.received` audit event.
- **Not done:**
  - the webhook against Stripe's real servers, which needs a public URL or the Stripe CLI, so it's covered by the signed-event test
  - a monthly gift through real checkout
  - live keys, and SRCA's own Stripe account

## Sponsor a need

Get involved (`#sponsor`), each focus-area page and a link under the home Give box offer fixed-amount, one-time sponsorships: a year of school, repairs for a family home and a W.A.S.H. station.

- **Price:** comes from the server's published content (`content.sponsorships`), never from the form. A tampered amount is ignored, and an unknown option is refused (400).
- **Checkout:** the Stripe product is named "Sponsorship: …" and its metadata carries the option id and title. The gift is recorded with `donations.designation` (migration `202612010012`), and the thank-you page, CRM note, audit event and Donations list show what was sponsored.
- **Editing:** staff edit titles, descriptions and amounts in **Site content → Giving → Sponsor a need**. Amounts must be whole dollars from 1 to 100,000.
- **Draft amounts:** the starting amounts are estimates. A year of school comes from the Ministry of Education's urban primary fee limit (SBD 1,200 ≈ $150); home repair ($1,500) and a W.A.S.H. station ($2,500) are placeholders. The note "Amounts are estimates to be confirmed by SRCA" shows until staff clear it after SRCA confirms the costs.
