exports.up=async db=>db.raw(`
  ALTER TABLE customer_message_settings ADD COLUMN on_staff_inquiry boolean NOT NULL DEFAULT false,
    ADD COLUMN on_staff_assignment boolean NOT NULL DEFAULT false;
  ALTER TABLE customer_message_outbox DROP CONSTRAINT customer_message_outbox_kind_check;
  ALTER TABLE customer_message_outbox ADD CONSTRAINT customer_message_outbox_kind_check CHECK(kind IN ('inquiry','donation','staff_inquiry','staff_assignment'));
  ALTER TABLE customer_message_outbox ADD COLUMN staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL;
`);
exports.down=async()=>{throw Error('Retain message history during application rollback.');};
