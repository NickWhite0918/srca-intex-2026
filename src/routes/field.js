const express = require('express');
const path = require('node:path');
const { audit, rateLimit } = require('../security');
const { submitEntry, fail } = require('../services');
const uploads = require('../field-uploads');
const v = require('../validation');
const access = require('../access');
const fieldDevices = require('../field-devices');
const { randomUUID } = require('node:crypto');
const staff = access.requirePermission('field.view');
const editors = access.requirePermission('field.submit');
function mountField(app, { db, config, storage }) {
  const publicDirectory = path.join(__dirname, '../../public/field');
  // String routes also match a trailing slash by default; only redirect the exact bare path.
  app.get(/^\/field$/, (req, res) => res.redirect('/field/'));
  app.get(
    '/field/',
    (req, res, next) => (!req.user ? res.redirect('/login?next=field') : staff(req, res, next)),
    (req, res) => res.sendFile(path.join(publicDirectory, 'index.html')),
  );
  app.get('/field/offline.html', (req, res) => res.sendFile(path.join(publicDirectory, 'index.html')));
  app.get('/field/manifest.webmanifest', (req, res) =>
    res.type('application/manifest+json').sendFile(path.join(publicDirectory, 'manifest.webmanifest')),
  );
  app.get('/field/sw.js', (req, res) =>
    res.set('Service-Worker-Allowed', '/field/').type('js').sendFile(path.join(publicDirectory, 'sw.js')),
  );
  async function corrections(req, res, error = '', status = 200) {
    const entries = await db('field_entries as e')
      .join('initiatives as i', 'i.id', 'e.initiative_id')
      .where({ 'e.recorded_by': req.user.id, 'e.status': 'rejected' })
      .select('e.*', 'i.name as initiative_name')
      .orderBy('e.reviewed_at', 'desc');
    res.status(status).render('field-corrections', {
      title: 'Correct field work',
      entries,
      error,
      notice: req.query.saved === 'yes' ? 'Corrections saved. Your report is waiting for review again.' : '',
    });
  }
  app.get('/field/corrections', editors, (req, res) => corrections(req, res));
  app.post('/field/corrections/:id', editors, async (req, res) => {
    try {
      await require('../field-corrections').resubmit(db, req.user, req.params.id, req.body);
      res.redirect(303, '/field/corrections?saved=yes');
    } catch (error) {
      if (![400, 403, 404, 409].includes(error.status)) throw error;
      await corrections(req, res, error.message, error.status);
    }
  });
  app.get('/api/field/bootstrap', staff, async (req, res) => {
    res.json({
      user: { id: req.user.id, display_name: req.user.display_name, role: req.user.role },
      canSubmit: access.can(req.user, 'field.submit') && !req.user.readOnlyPreview,
      csrf: req.session.csrf,
      fieldDevice: req.fieldDevice || (await fieldDevices.status(db, req, req.user)),
      initiatives: await db('initiatives')
        .where({ active: true, is_demo: false })
        .select('id', 'name', 'kind', 'pillar_id')
        .orderBy('name'),
    });
  });
  app.post('/api/field/device/forget', async (req, res) => {
    await fieldDevices.forget(db, req, res, config);
    res.json({ forgotten: true });
  });
  app.post('/admin/field/projects', async (req, res) => {
    await db.transaction(async (tx) => {
      if (!req.user || (await access.current(tx, req.user)).role !== 'admin')
        throw access.fail('Admin access required.');
      const name = v.text(req.body.name, 'project name', 120),
        kind = v.choice(req.body.kind, ['project', 'business'], 'project type'),
        pillar = v.choice(req.body.pillar, v.pillars, 'focus area');
      if (req.body.confirm !== 'yes' || /^example\b/i.test(name))
        throw fail('Confirm this is a real SRCA project or operating business, with its real name.');
      const id = randomUUID(),
        slug =
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 60) +
          '-' +
          id.slice(0, 8);
      await tx('initiatives').insert({
        id,
        name,
        slug,
        kind,
        pillar_id: pillar,
        locality: v.text(req.body.locality || '', 'locality', 120, false),
        is_demo: false,
        active: true,
      });
      await audit(tx, req.user.id, 'field.project_created', 'initiative', id);
    });
    res.redirect(303, '/admin/review#field-projects');
  });
  app.post('/api/field/entries', editors, rateLimit(db, config, 'field', 100), async (req, res) => {
    const result = await submitEntry(db, req.user, req.body);
    res.status(result.conflict ? 409 : result.duplicate ? 200 : 201).json(
      result.conflict
        ? {
            ...result,
            error:
              result.resolution === 'kept_current'
                ? 'Staff kept the other version of this entry. Your version is saved on the server for the record.'
                : 'A different version already exists. Both versions were preserved. Ask staff to review Sync conflicts.',
          }
        : result,
    );
  });
  app.put(
    '/api/field/entries/:entryId/photos/:id',
    editors,
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }),
    async (req, res) => {
      const id = v.uuid(req.params.id),
        entryId = v.uuid(req.params.entryId);
      if (!Buffer.isBuffer(req.body) || !req.body.length)
        throw fail('Upload a JPEG, PNG, or WebP photo under 5 MB.');
      const result = await require('../field-photo-store').storePhoto(
        db,
        storage,
        req.user,
        entryId,
        id,
        req.body,
      );
      res.json(result);
    },
  );
  // Resumable photo uploads (src/field-uploads.js): the device asks how much the server has, then sends the
  // rest in chunks with Upload-Offset (where the chunk starts) and Upload-Length (the photo's full size).
  app.get('/api/field/entries/:entryId/photos/:id/upload', editors, async (req, res) => {
    res.json(await uploads.uploadStatus(db, req.user, req.params.entryId, req.params.id, storage));
  });
  app.patch(
    '/api/field/entries/:entryId/photos/:id/upload',
    editors,
    express.raw({ type: 'application/offset+octet-stream', limit: uploads.MAX_CHUNK }),
    async (req, res) => {
      const result = await uploads.appendChunk(db, storage, req.user, req.params.entryId, req.params.id, {
        offset: Number(req.get('upload-offset')),
        total: Number(req.get('upload-length')),
        chunk: req.body,
      });
      // 409 tells the device the server has a different number of bytes; it continues from `received`.
      res
        .status(result.mismatch ? 409 : 200)
        .set('Upload-Offset', String(result.received ?? ''))
        .json(result);
    },
  );
  app.get('/admin/media/:id', staff, async (req, res) => {
    const asset = await access
      .scopeEntries(db('entry_assets as a').join('field_entries as e', 'e.id', 'a.entry_id'), req.user)
      .where('a.id', v.uuid(req.params.id))
      .whereNotNull('a.uploaded_at')
      .select('a.*')
      .first();
    if (!asset) return res.sendStatus(404);
    res
      .type('webp')
      .set('Cache-Control', 'no-store')
      .send(asset.demo_placeholder?await require('../demo-photo').image():await storage.get(asset.object_key));
  });
}
module.exports = { mountField };
