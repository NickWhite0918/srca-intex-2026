// Stripe may omit contact details. Keep a real lead for every recorded gift without inventing an email.
// Present emails remain unique/normalized; unidentified donors are not guessed to be the same person.
exports.up = async db => {
  await db.raw(`
    ALTER TABLE contacts ALTER COLUMN email DROP NOT NULL;
    INSERT INTO contacts(id,email,display_name,country,type,status)
      SELECT gen_random_uuid(), source.email, coalesce(source.name,source.email), 'Not given','donor','New'
      FROM (SELECT DISTINCT ON (lower(trim(donor_email))) lower(trim(donor_email)) email,
        nullif(trim(donor_name),'') name FROM donations WHERE contact_id IS NULL
        AND donor_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' ORDER BY lower(trim(donor_email)),received_at DESC) source
      ON CONFLICT(email) DO NOTHING;
    UPDATE donations d SET contact_id=c.id FROM contacts c
      WHERE d.contact_id IS NULL AND c.email=lower(trim(d.donor_email));
    DO $$ DECLARE gift record; lead_id uuid;
    BEGIN
      FOR gift IN SELECT id,donor_name FROM donations WHERE contact_id IS NULL LOOP
        INSERT INTO contacts(id,email,display_name,country,type,status)
          VALUES(gen_random_uuid(),NULL,coalesce(nullif(trim(gift.donor_name),''),'Online donor'),'Not given','donor','New') RETURNING id INTO lead_id;
        UPDATE donations SET contact_id=lead_id WHERE id=gift.id;
      END LOOP;
    END $$;
  `);
};
// Deliberately fails while an unidentified donor remains; never delete records to roll back.
exports.down = async db => { await db.raw('ALTER TABLE contacts ALTER COLUMN email SET NOT NULL;'); };
