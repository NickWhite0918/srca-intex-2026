// Resumable field photo uploads and staff conflict resolution.
// photo_uploads holds the bytes of a photo still being uploaded in chunks; the row is removed once the photo is
// complete and stored. sync_conflicts gains the staff decision, who made it, a snapshot of the entry it replaced
// (so originals are never lost), and a hash of the incoming version so a device's retries don't add duplicates.
exports.up = async function up(db) {
  await db.raw(`
    CREATE TABLE photo_uploads (
      asset_id uuid PRIMARY KEY REFERENCES entry_assets(id) ON DELETE CASCADE,
      total_bytes integer NOT NULL CHECK (total_bytes BETWEEN 1 AND 5242880),
      received_bytes integer NOT NULL DEFAULT 0 CHECK (received_bytes BETWEEN 0 AND total_bytes),
      data bytea NOT NULL DEFAULT ''::bytea,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE sync_conflicts
      ADD COLUMN candidate_hash text,
      ADD COLUMN resolution text CHECK (resolution IN ('kept_current', 'used_incoming')),
      ADD COLUMN resolved_by uuid REFERENCES staff_users(id),
      ADD COLUMN resolution_note text,
      ADD COLUMN previous jsonb,
      ADD CONSTRAINT sync_conflicts_resolution_complete CHECK (resolution IS NULL OR resolved_at IS NOT NULL);
    CREATE INDEX sync_conflicts_open_idx ON sync_conflicts(entry_id, candidate_hash) WHERE resolved_at IS NULL;
  `);
};
exports.down = async function down(db) {
  await db.raw(`
    DROP INDEX sync_conflicts_open_idx;
    ALTER TABLE sync_conflicts DROP CONSTRAINT sync_conflicts_resolution_complete, DROP COLUMN previous, DROP COLUMN resolution_note,
      DROP COLUMN resolved_by, DROP COLUMN resolution, DROP COLUMN candidate_hash;
    DROP TABLE photo_uploads;
  `);
};
