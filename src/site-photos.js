// Page photos: keep the full original, and crop it on the server to the slot's size using two simple
// settings staff choose in the editor: a focus point (what must stay in view) and a zoom level.
// The original is stored once per upload; every adjustment renders a new WebP, so each version can be
// reviewed, published and restored like any other content. Photos SRCA never replaced use the bundled
// file in public/images as their original.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const bundled = file => path.join(__dirname, '../public/images', file);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// The part of a W×H original that becomes the slot's w×h photo. At zoom 1 it is the largest area with the
// slot's shape; zooming in shrinks it. It is centred on the focus point (percentages) but never leaves the image.
function cropBox(W, H, w, h, focusX = 50, focusY = 50, zoom = 1) {
  const ratio = w / h;
  let width = W, height = W / ratio;
  if (height > H) { height = H; width = H * ratio; }
  width /= zoom; height /= zoom;
  const left = clamp(focusX / 100 * W - width / 2, 0, W - width);
  const top = clamp(focusY / 100 * H - height / 2, 0, H - height);
  return { left: Math.round(left), top: Math.round(top), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

// Reads the adjustment settings from a form or upload query, with safe defaults.
function readAdjustments(input = {}) {
  const number = (value, min, max, fallback) => { const n = Number(value); return Number.isFinite(n) ? clamp(n, min, max) : fallback; };
  return { focus_x: Math.round(number(input.focus_x, 0, 100, 50)), focus_y: Math.round(number(input.focus_y, 0, 100, 50)), zoom: Math.round(number(input.zoom, 1, 3, 1) * 100) / 100 };
}

function createSitePhotos(storage) {
  return {
    // Stores the uploaded original (rotated upright, at most 2400 px on its long side) and returns its key.
    async storeOriginal(upload) {
      const data = await sharp(upload, { limitInputPixels: 60000000 }).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
      const key = `${crypto.randomUUID()}.webp`;
      await storage.put(key, data);
      return key;
    },
    // The original for a version: an uploaded one, or the bundled file the page uses today.
    original(slot, sourceKey) {
      return sourceKey ? storage.get(sourceKey) : fs.readFile(bundled(slot.file));
    },
    // Crops the original to the slot with the chosen focus and zoom, stores the result and returns its key.
    async render(slot, sourceKey, adjustments) {
      const source = await this.original(slot, sourceKey);
      const { width: W, height: H } = await sharp(source).metadata();
      const box = cropBox(W, H, slot.width, slot.height, adjustments.focus_x, adjustments.focus_y, adjustments.zoom);
      const data = await sharp(source).extract(box).resize(slot.width, slot.height, { fit: 'cover' }).webp({ quality: 72 }).toBuffer();
      const key = `${crypto.randomUUID()}.webp`;
      await storage.put(key, data);
      return key;
    },
  };
}

module.exports = { createSitePhotos, cropBox, readAdjustments };
