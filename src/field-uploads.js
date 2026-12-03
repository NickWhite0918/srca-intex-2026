// Resumable field photo uploads (tus-style). The device sends a photo in chunks with the byte offset it starts
// at; the server appends each chunk only if the offset matches what it already has, so a dropped connection,
// a repeated chunk or two devices retrying at once can never corrupt or duplicate a photo. The device asks
// how much the server has (status) and continues from there. When the last byte arrives, the photo is
// checked, resized to WebP, stored and marked uploaded exactly once, and the partial bytes are deleted.
const { fail } = require('./services');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_CHUNK = 1024 * 1024;

const { lockAsset, storePhoto } = require('./field-photo-store');
const digest = (data) => require('node:crypto').createHash('sha256').update(data).digest('hex');

async function uploadStatus(db, user, entryId, assetId, storage) {
  const status = await db.transaction(async (tx) => {
    const { asset } = await lockAsset(tx, user, entryId, assetId);
    if (asset.uploaded_at) return { uploaded: true, received: null, total: null };
    const partial = await tx('photo_uploads')
      .where({ asset_id: asset.id })
      .select('received_bytes', 'total_bytes', 'data')
      .first();
    return {
      uploaded: false,
      received: partial?.received_bytes || 0,
      total: partial?.total_bytes || null,
      data: partial?.data,
    };
  });
  if (storage && status.total && status.received === status.total) {
    return {
      ...(await storePhoto(db, storage, user, entryId, assetId, status.data, {
        resumable: true,
        validPartial: async (tx) => {
          const row = await tx('photo_uploads').where({ asset_id: assetId }).first();
          return row && digest(row.data) === digest(status.data);
        },
      })),
      received: status.total,
      total: status.total,
    };
  }
  delete status.data;
  return status;
}

// Appends one chunk. offset = bytes the device believes the server has; total = the photo's full size.
async function appendChunk(db, storage, user, entryId, assetId, { offset, total, chunk }) {
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(total) || total < 1 || total > MAX_BYTES)
    throw fail('Upload a JPEG, PNG, or WebP photo under 5 MB.');
  if (!Buffer.isBuffer(chunk) || !chunk.length || chunk.length > MAX_CHUNK || offset + chunk.length > total)
    throw fail('That part of the photo upload is not valid. The app will retry.');
  const result = await db.transaction(async (tx) => {
    const { entry, asset } = await lockAsset(tx, user, entryId, assetId);
    if (asset.uploaded_at) return { uploaded: true, duplicate: true, received: total };
    if (entry.status !== 'pending') throw fail('This entry has already been reviewed.', 409);
    let partial = await tx('photo_uploads').where({ asset_id: asset.id }).first();
    // Starting again (offset 0) or a different file size replaces any earlier partial upload.
    if (partial && (offset === 0 || partial.total_bytes !== total)) {
      await tx('photo_uploads').where({ asset_id: asset.id }).del();
      partial = null;
    }
    const received = partial?.received_bytes || 0;
    if (offset !== received) return { uploaded: false, mismatch: true, received, total };
    let data;
    if (partial) {
      await tx('photo_uploads')
        .where({ asset_id: asset.id })
        .update({
          data: tx.raw('data || ?', [chunk]),
          received_bytes: received + chunk.length,
          updated_at: tx.fn.now(),
        });
    } else {
      await tx('photo_uploads').insert({
        asset_id: asset.id,
        total_bytes: total,
        received_bytes: chunk.length,
        data: chunk,
      });
    }
    const now = received + chunk.length;
    if (now < total) return { uploaded: false, received: now, total };
    // Last chunk: check and store the photo, then drop the partial bytes.
    data = (await tx('photo_uploads').where({ asset_id: asset.id }).select('data').first()).data;
    return { data, checksum: digest(data) };
  });
  if (!result.data) return result;
  return {
    ...(await storePhoto(db, storage, user, entryId, assetId, result.data, {
      resumable: true,
      validPartial: async (tx) => {
        const row = await tx('photo_uploads').where({ asset_id: assetId }).first();
        return row && row.received_bytes === total && digest(row.data) === result.checksum;
      },
    })),
    received: total,
    total,
  };
}

module.exports = { uploadStatus, appendChunk, MAX_CHUNK };
