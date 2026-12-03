exports.up = async db => { await db.raw(`
  ALTER TABLE contacts ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
  ALTER TABLE field_entries ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
  ALTER TABLE entry_assets ADD COLUMN demo_placeholder boolean NOT NULL DEFAULT false;
  ALTER TABLE donations ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
  ALTER TABLE staff_users ADD COLUMN purged_at timestamptz;
  CREATE TABLE contact_responses (
    id uuid PRIMARY KEY, contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    inquiry_id uuid REFERENCES inquiries(id) ON DELETE SET NULL,
    staff_id uuid REFERENCES staff_users(id), channel text NOT NULL CHECK(channel IN ('email','sms','phone','other')),
    summary text NOT NULL DEFAULT '', occurred_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX contact_responses_contact_idx ON contact_responses(contact_id, occurred_at DESC);
  INSERT INTO contact_responses(id,contact_id,inquiry_id,channel,summary,occurred_at)
    SELECT id,contact_id,id,'other','Historical staff response; channel was not recorded.',staff_responded_at
    FROM inquiries WHERE staff_responded_at IS NOT NULL;
`); if(typeof db!=='function'||process.env.TEST_DATABASE_URL)return; const actor=await db('staff_users').where({role:'admin',active:true}).whereNull('deleted_at').orderBy('created_at').first(); if(actor)await require('../demo-v1').seedDemo(db,actor); };
exports.down = async () => { throw Error('Retain response history and permanent-removal evidence. Use a forward correction.'); };
