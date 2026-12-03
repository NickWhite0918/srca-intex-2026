// Correct only known stale wording by publishing a new revision; retain every previous revision.
exports.up = db => db.raw(`
  DO $$ DECLARE r record; patched jsonb; next_id uuid; next_number integer; BEGIN
    FOR r IN SELECT i.id AS item, i.kind, i.key, i.initiative_id, v.* FROM content_items i
      JOIN content_revisions v ON v.id=i.published_revision_id
      WHERE (i.kind='page' AND i.key IN ('sponsorships','copy-cookies','copy-privacy'))
         OR (i.kind='business' AND i.initiative_id='10000000-0000-4000-8000-000000000003')
    LOOP
      SELECT jsonb_object_agg(key, CASE
        WHEN r.key='sponsorships' AND key='option1_title' AND value#>>'{}'='Funds a business' THEN to_jsonb('Repairs for a family home'::text)
        WHEN r.kind='business' AND key='summary' AND value#>>'{}' LIKE 'Sample business for testing%' THEN to_jsonb('Example business showing how approved employment and revenue reports appear on the site.'::text)
        WHEN r.key='copy-privacy' AND value#>>'{}'='The site uses one essential cookie to keep forms secure and staff signed in, and no advertising or tracking cookies. See the' THEN to_jsonb('The site uses an essential session cookie for secure forms and staff sign-in, and an optional 30-day cookie when staff choose to remember a personal phone for field work. There are no advertising or tracking cookies. See the'::text)
        ELSE value END) INTO patched FROM jsonb_each(r.fields);
      IF patched IS DISTINCT FROM r.fields THEN
        next_id := gen_random_uuid(); SELECT coalesce(max(number),0)+1 INTO next_number FROM content_revisions WHERE item_id=r.item;
        UPDATE content_revisions SET state='retired' WHERE id=r.id;
        INSERT INTO content_revisions(id,item_id,number,fields,state,change_note,created_by,published_by,published_at)
          VALUES(next_id,r.item,next_number,patched,'published','Correct known starter or cookie wording; preserve prior revision.',r.created_by,r.published_by,now());
        UPDATE content_items SET published_revision_id=next_id,version=version+1,updated_at=now() WHERE id=r.item;
      END IF;
    END LOOP;
  END $$;
  CREATE TABLE field_entry_history (
    id uuid PRIMARY KEY, entry_id uuid NOT NULL REFERENCES field_entries(id) ON DELETE CASCADE,
    version integer NOT NULL, changed_by uuid REFERENCES staff_users(id) ON DELETE SET NULL,
    snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(entry_id,version)
  );
`);
exports.down = async () => { throw Error('Retain corrections and private report history during rollback.'); };
