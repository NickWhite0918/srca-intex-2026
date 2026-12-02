// Resumable field photo uploads (tus-style). The device sends a photo in chunks with the byte offset it starts
// at; the server appends each chunk only if the offset matches what it already has, so a dropped connection,
// a repeated chunk or two devices retrying at once can never corrupt or duplicate a photo. The device asks
// how much the server has (status) and continues from there. When the last byte arrives, the photo is
// checked, resized to WebP, stored and marked uploaded exactly once, and the partial bytes are deleted.
const sharp = require('sharp');
const { audit } = require('./security');
const { fail } = require('./services');
const v = require('./validation');
const access=require('./access');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_CHUNK = 1024 * 1024;

// Loads the entry (owned by this user) and locks the photo for the rest of the transaction.
async function lockAsset(tx, user, entryId, assetId) {
  const current=await access.current(tx,user);if(!access.can(current,'field.submit'))throw access.fail('Your access changed.');
  const entry = await tx('field_entries').where({ id: v.uuid(entryId), recorded_by: user.id }).first();
  if (!entry) throw fail('Entry not found.', 404);
  const asset = await tx('entry_assets').where({ id: v.uuid(assetId), entry_id: entry.id }).forUpdate().first();
  if (!asset) throw fail('Photo not found.', 404);
  return { entry, asset };
}

async function uploadStatus(db, user, entryId, assetId) {
  return db.transaction(async tx => {
    const { asset } = await lockAsset(tx, user, entryId, assetId);
    if (asset.uploaded_at) return { uploaded: true, received: null, total: null };
    const partial = await tx('photo_uploads').where({ asset_id: asset.id }).select('received_bytes', 'total_bytes').first();
    return { uploaded: false, received: partial?.received_bytes || 0, total: partial?.total_bytes || null };
  });
}

// Appends one chunk. offset = bytes the device believes the server has; total = the photo's full size.
async function appendChunk(db, storage, user, entryId, assetId, { offset, total, chunk }) {
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(total) || total < 1 || total > MAX_BYTES) throw fail('Upload a JPEG, PNG, or WebP photo under 5 MB.');
  if (!Buffer.isBuffer(chunk) || !chunk.length || chunk.length > MAX_CHUNK || offset + chunk.length > total) throw fail('That part of the photo upload is not valid. The app will retry.');
  return db.transaction(async tx => {
    const { entry, asset } = await lockAsset(tx, user, entryId, assetId);
    if (asset.uploaded_at) return { uploaded: true, duplicate: true, received: total };
    if (entry.status !== 'pending') throw fail('This entry has already been reviewed.', 409);
    let partial = await tx('photo_uploads').where({ asset_id: asset.id }).first();
    // Starting again (offset 0) or a different file size replaces any earlier partial upload.
    if (partial && (offset === 0 || partial.total_bytes !== total)) { await tx('photo_uploads').where({ asset_id: asset.id }).del(); partial = null; }
    const received = partial?.received_bytes || 0;
    if (offset !== received) return { uploaded: false, mismatch: true, received, total };
    let data;
    if (partial) {
      await tx('photo_uploads').where({ asset_id: asset.id }).update({ data: tx.raw('data || ?', [chunk]), received_bytes: received + chunk.length, updated_at: tx.fn.now() });
    } else {
      await tx('photo_uploads').insert({ asset_id: asset.id, total_bytes: total, received_bytes: chunk.length, data: chunk });
    }
    const now = received + chunk.length;
    if (now < total) return { uploaded: false, received: now, total };
    // Last chunk: check and store the photo, then drop the partial bytes.
    data = (await tx('photo_uploads').where({ asset_id: asset.id }).select('data').first()).data;
    let webp;
    try { webp = await sharp(data, { limitInputPixels: 40000000 }).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer(); }
    catch {
      await tx('photo_uploads').where({ asset_id: asset.id }).del();
      throw fail('This photo could not be read. Choose a JPEG, PNG, or WebP image.');
    }
    const objectKey = `${asset.id}.webp`;
    await storage.put(objectKey, webp);
    await tx('entry_assets').where({ id: asset.id }).update({ object_key: objectKey, uploaded_at: new Date() });
    await tx('photo_uploads').where({ asset_id: asset.id }).del();
    await audit(tx, user.id, 'field.photo-uploaded', 'asset', asset.id, { bytes: webp.length, resumable: true });
    return { uploaded: true, received: total, total };
  });
}

module.exports = { uploadStatus, appendChunk, MAX_CHUNK };
