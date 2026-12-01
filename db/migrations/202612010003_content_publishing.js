// Staff-managed public content: page sections, business profiles and stories.
// content_items is one row per piece of content; content_revisions keeps every saved version.
// A revision moves draft -> in_review -> published; an older published revision becomes retired.
// Saves never overwrite a revision, so the full history can be inspected and restored.
exports.up = async function up(db) {
  await db.raw(`
    CREATE TABLE content_items (
      id uuid PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('page','business','story')),
      key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
      label text NOT NULL,
      initiative_id uuid REFERENCES initiatives(id),
      published_revision_id uuid,
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_by uuid REFERENCES staff_users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((kind = 'business') = (initiative_id IS NOT NULL))
    );
    CREATE UNIQUE INDEX content_items_business_idx ON content_items(initiative_id) WHERE initiative_id IS NOT NULL;
    CREATE TABLE content_revisions (
      id uuid PRIMARY KEY,
      item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
      number integer NOT NULL CHECK (number > 0),
      fields jsonb NOT NULL,
      state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','in_review','published','retired')),
      change_note text NOT NULL DEFAULT '',
      restored_from integer,
      created_by uuid NOT NULL REFERENCES staff_users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      submitted_by uuid REFERENCES staff_users(id),
      submitted_at timestamptz,
      published_by uuid REFERENCES staff_users(id),
      published_at timestamptz,
      UNIQUE (item_id, number)
    );
    CREATE INDEX content_revisions_item_idx ON content_revisions(item_id, number DESC);
    ALTER TABLE content_items ADD CONSTRAINT content_items_published_fk
      FOREIGN KEY (published_revision_id) REFERENCES content_revisions(id) DEFERRABLE INITIALLY DEFERRED;
  `);
};
exports.down = async function down(db) {
  await db.raw('ALTER TABLE content_items DROP CONSTRAINT content_items_published_fk; DROP TABLE content_revisions; DROP TABLE content_items;');
};
