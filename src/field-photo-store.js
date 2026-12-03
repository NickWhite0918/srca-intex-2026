const sharp = require('sharp');
const { randomUUID } = require('node:crypto');
const { audit } = require('./security');
const access = require('./access');
const v = require('./validation');
const fail = (message, status = 400) => Object.assign(Error(message), { status });
async function lockAsset(tx, actor, entryId, assetId) {
  const user = await access.current(tx, actor);
  if (!access.can(user, 'field.submit')) throw fail('Your access changed.', 403);
  const entry = await tx('field_entries')
    .where({ id: v.uuid(entryId), recorded_by: actor.id })
    .forUpdate()
    .first();
  if (!entry) throw fail('Entry not found.', 404);
  const asset = await tx('entry_assets')
    .where({ id: v.uuid(assetId), entry_id: entry.id })
    .forUpdate()
    .first();
  if (!asset) throw fail('Photo not found.', 404);
  if (!asset.uploaded_at && entry.status !== 'pending')
    throw fail('This entry has already been reviewed.', 409);
  return { entry, asset };
}
async function storePhoto(
  db,
  storage,
  actor,
  entryId,
  assetId,
  data,
  { resumable = false, validPartial = () => true } = {},
) {
  // Verify permission before expensive work, then verify again when committing. No DB locks span Sharp/S3.
  const before = await db.transaction((tx) => lockAsset(tx, actor, entryId, assetId));
  if (before.asset.uploaded_at) return { id: assetId, uploaded: true, duplicate: true };
  let webp;
  try {
    webp = await sharp(data, { limitInputPixels: 40000000 })
      .rotate()
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
  } catch {
    throw fail('This photo could not be read. Choose a JPEG, PNG, or WebP image.');
  }
  const objectKey = `${randomUUID()}.webp`;
  let committed = false;
  try {
    await storage.put(objectKey, webp);
    return await db
      .transaction(async (tx) => {
        const { entry, asset } = await lockAsset(tx, actor, entryId, assetId);
        if (asset.uploaded_at) return { id: assetId, uploaded: true, duplicate: true };
        if (entry.version !== before.entry.version || !(await validPartial(tx)))
          throw fail('The entry or photo changed during upload. Retry from the saved copy.', 409);
        await tx('entry_assets')
          .where({ id: assetId })
          .update({ object_key: objectKey, uploaded_at: tx.fn.now() });
        await tx('photo_uploads').where({ asset_id: assetId }).delete();
        await audit(tx, actor.id, 'field.photo-uploaded', 'asset', assetId, {
          bytes: webp.length,
          resumable,
        });
        // Mark only after the transaction commits (below).
        return { id: assetId, uploaded: true, objectKey };
      })
      .then((result) => {
        committed = result.objectKey === objectKey;
        delete result.objectKey;
        return result;
      });
  } finally {
    if (!committed) await storage.remove(objectKey);
  }
}
module.exports = { lockAsset, storePhoto };
