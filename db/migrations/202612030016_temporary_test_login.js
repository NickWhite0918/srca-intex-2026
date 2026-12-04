exports.up = async db => {
  await db.raw(`
    ALTER TABLE staff_users ADD COLUMN login_name text UNIQUE;
    ALTER TABLE staff_users ADD COLUMN test_login_until timestamptz;
    ALTER TABLE staff_users ADD CONSTRAINT staff_test_login_shape CHECK (
      (login_name IS NULL AND test_login_until IS NULL) OR
      (login_name = 'test' AND test_login_until IS NOT NULL)
    );
  `);
};
exports.down = async () => { throw Error('Use a forward migration and disable the temporary account first.'); };
