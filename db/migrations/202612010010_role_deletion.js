// Keep historical invitation references; deleted roles are unavailable for new assignments.
exports.up = async db => {
  await db.raw('ALTER TABLE staff_roles ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid;');
};
exports.down = async db => {
  await db.raw('ALTER TABLE staff_roles DROP COLUMN deleted_at, DROP COLUMN deleted_by;');
};
