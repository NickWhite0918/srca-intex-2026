const express = require('express');
const path = require('node:path');
const sharp = require('sharp');
const { requireRole, audit, rateLimit } = require('../security');
const { submitEntry, fail } = require('../services');
const uploads = require('../field-uploads');
const v = require('../validation');
const access=require('../access');
const staff = access.requirePermission('field.view');
const editors = access.requirePermission('field.submit');
function mountField(app, { db, config, storage }) {
  const publicDirectory = path.join(__dirname, '../../public/field');
  // String routes also match a trailing slash by default; only redirect the exact bare path.
  app.get(/^\/field$/, (req, res) => res.redirect('/field/'));
  app.get('/field/', staff, (req, res) => res.sendFile(path.join(publicDirectory, 'index.html')));
  app.get('/field/offline.html', (req, res) => res.sendFile(path.join(publicDirectory, 'index.html')));
  app.get('/field/manifest.webmanifest', (req, res) => res.type('application/manifest+json').sendFile(path.join(publicDirectory, 'manifest.webmanifest')));
  app.get('/field/sw.js', (req, res) => res.set('Service-Worker-Allowed', '/field/').type('js').sendFile(path.join(publicDirectory, 'sw.js')));
  app.get('/api/field/bootstrap', staff, async (req, res) => {
    res.json({ user: {id:req.user.id,display_name:req.user.display_name,role:req.user.role}, canSubmit:access.can(req.user,'field.submit')&&!req.user.readOnlyPreview, csrf: req.session.csrf, initiatives: await db('initiatives').where({ active: true }).select('id', 'name', 'kind', 'pillar_id').orderBy('name') });
  });
  app.post('/api/field/entries', editors, rateLimit(db, config, 'field', 100), async (req, res) => {
    const result = await submitEntry(db, req.user, req.body);
    res.status(result.conflict ? 409 : result.duplicate ? 200 : 201).json(result.conflict ? { ...result, error: result.resolution === 'kept_current' ? 'Staff kept the other version of this entry. Your version is saved on the server for the record.' : 'A different version already exists. Both versions were preserved. Ask staff to review Sync conflicts.' } : result);
  });
  app.put('/api/field/entries/:entryId/photos/:id', editors, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }), async (req, res) => {
    const id = v.uuid(req.params.id), entryId = v.uuid(req.params.entryId);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fail('Upload a JPEG, PNG, or WebP photo under 5 MB.');
    const result = await db.transaction(async tx => {
      const current=await access.current(tx,req.user);if(!access.can(current,'field.submit'))throw fail('Your access changed.',403);
      const entry = await tx('field_entries').where({ id: entryId, recorded_by: req.user.id }).first();
      if (!entry) throw fail('Entry not found.', 404);
      const asset = await tx('entry_assets').where({ id, entry_id: entryId }).forUpdate().first();
      if (!asset) throw fail('Photo not found.', 404);
      if (asset.uploaded_at) return { id, uploaded: true, duplicate: true };
      if (entry.status !== 'pending') throw fail('This entry has already been reviewed.', 409);
      let data;
      try { data = await sharp(req.body, { limitInputPixels: 40000000 }).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer(); }
      catch { throw fail('This photo could not be read. Choose a JPEG, PNG, or WebP image.'); }
      const objectKey = `${id}.webp`;
      await storage.put(objectKey, data);
      await tx('entry_assets').where({ id }).update({ object_key: objectKey, uploaded_at: new Date() });
      await audit(tx, req.user.id, 'field.photo-uploaded', 'asset', id, { bytes: data.length });
      return { id, uploaded: true };
    });
    res.json(result);
  });
  // Resumable photo uploads (src/field-uploads.js): the device asks how much the server has, then sends the
  // rest in chunks with Upload-Offset (where the chunk starts) and Upload-Length (the photo's full size).
  app.get('/api/field/entries/:entryId/photos/:id/upload', editors, async (req, res) => {
    res.json(await uploads.uploadStatus(db, req.user, req.params.entryId, req.params.id));
  });
  app.patch('/api/field/entries/:entryId/photos/:id/upload', editors, express.raw({ type: 'application/offset+octet-stream', limit: uploads.MAX_CHUNK }), async (req, res) => {
    const result = await uploads.appendChunk(db, storage, req.user, req.params.entryId, req.params.id, {
      offset: Number(req.get('upload-offset')), total: Number(req.get('upload-length')), chunk: req.body,
    });
    // 409 tells the device the server has a different number of bytes; it continues from `received`.
    res.status(result.mismatch ? 409 : 200).set('Upload-Offset', String(result.received ?? '')).json(result);
  });
  app.get('/admin/media/:id', staff, async (req, res) => {
    const asset = await access.scopeEntries(db('entry_assets as a').join('field_entries as e','e.id','a.entry_id'),req.user).where('a.id',v.uuid(req.params.id)).whereNotNull('a.uploaded_at').select('a.*').first();
    if (!asset) return res.sendStatus(404);
    res.type('webp').set('Cache-Control', 'no-store').send(await storage.get(asset.object_key));
  });
}
module.exports = { mountField };
