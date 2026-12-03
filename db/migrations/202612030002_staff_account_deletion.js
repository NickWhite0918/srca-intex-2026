exports.up = async function up(db) {
  await db.raw(`
    ALTER TABLE staff_users ADD COLUMN deleted_at timestamptz,
      ADD CONSTRAINT staff_users_deleted_inactive CHECK (deleted_at IS NULL OR NOT active);
  `);
};

exports.down = async function down(db) {
  await db.raw('ALTER TABLE staff_users DROP CONSTRAINT staff_users_deleted_inactive, DROP COLUMN deleted_at');
};
