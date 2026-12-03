// Monthly (recurring) gifts: one row per Stripe subscription, so staff can see who gives monthly and whether the
// gift is still active. Each later monthly charge (Stripe invoice) is also recorded in donations, keyed by its
// invoice id, so Donation history shows every month, not just the first. See src/recurring-gifts.js.
exports.up = async db => db.raw(`
  CREATE TABLE recurring_gifts (
    stripe_subscription_id text PRIMARY KEY CHECK (stripe_subscription_id ~ '^sub_[A-Za-z0-9]+$'),
    contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    currency text NOT NULL DEFAULT 'usd' CHECK (currency ~ '^[a-z]{3}$'),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','past_due','canceled')),
    livemode boolean NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    last_paid_at timestamptz,
    canceled_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX recurring_gifts_contact_idx ON recurring_gifts (contact_id);
  ALTER TABLE donations DROP CONSTRAINT donations_stripe_session_id_check;
  ALTER TABLE donations ADD CONSTRAINT donations_stripe_session_id_check CHECK (stripe_session_id ~ '^cs_(test|live)_[A-Za-z0-9]+$' OR stripe_session_id ~ '^in_[A-Za-z0-9]+$');
  INSERT INTO recurring_gifts (stripe_subscription_id, contact_id, amount_cents, currency, livemode, started_at, last_paid_at)
    SELECT DISTINCT ON (stripe_reference) stripe_reference, contact_id, amount_cents, currency, livemode, received_at, received_at
    FROM donations WHERE frequency = 'monthly' AND stripe_reference ~ '^sub_[A-Za-z0-9]+$'
    ORDER BY stripe_reference, received_at
    ON CONFLICT DO NOTHING;
`);
exports.down = async () => { throw Error('Retain recurring gift history during application rollback.'); };
