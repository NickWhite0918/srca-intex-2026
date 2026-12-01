// Online gifts made through Stripe Checkout. One row per completed Checkout Session; the unique session id
// makes recording idempotent, so the webhook and the thank-you page can both record a gift safely.
// No card data is ever stored: Stripe keeps it.
exports.up = async function up(db) {
  await db.raw(`
    CREATE TABLE donations (
      id uuid PRIMARY KEY,
      stripe_session_id text NOT NULL UNIQUE CHECK (stripe_session_id ~ '^cs_(test|live)_[A-Za-z0-9]+$'),
      stripe_reference text,
      frequency text NOT NULL CHECK (frequency IN ('once','monthly')),
      amount_cents integer NOT NULL CHECK (amount_cents > 0),
      currency text NOT NULL DEFAULT 'usd' CHECK (currency ~ '^[a-z]{3}$'),
      donor_name text,
      donor_email text CHECK (donor_email IS NULL OR donor_email = lower(donor_email)),
      contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
      livemode boolean NOT NULL,
      received_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX donations_received_idx ON donations(received_at DESC);
  `);
};
exports.down = async function down(db) {
  await db.raw('DROP TABLE donations');
};
