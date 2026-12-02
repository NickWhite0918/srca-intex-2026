// Preserve the field app's existing coordinates-or-reason rule at the database boundary.
exports.up = async db => {
  await db.raw(`
    ALTER TABLE field_entries ADD CONSTRAINT field_entries_location_pair_or_reason_check
      CHECK (
        (latitude IS NOT NULL AND longitude IS NOT NULL)
        OR (
          latitude IS NULL AND longitude IS NULL
          AND coalesce(location_unavailable_reason ~ '[^[:space:]]', false)
        )
      );
`);
};

exports.down = async db => {
  await db.raw('ALTER TABLE field_entries DROP CONSTRAINT field_entries_location_pair_or_reason_check;');
};
