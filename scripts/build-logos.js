// Builds the web logo files from the team's source artwork.
// Usage: node scripts/build-logos.js <compact-mark-image> <full-logo-image>
// Writes public/images/logo-mark.webp, public/images/logo-mark-large.webp, public/images/logo-full.webp, public/favicon.png, public/srca-icon.png,
// and the field app icons (public/icon-192.png, public/icon-512.png).
// The source art has a white background; near-white pixels become transparent so the logo
// sits cleanly on the site's off-white header without a visible white box.
const path = require('node:path');
const sharp = require('sharp');

const root = path.join(__dirname, '..');
const out = (...parts) => path.join(root, 'public', ...parts);

async function transparentWhite(input, width) {
  const { data, info } = await sharp(input).resize({ width, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const lightest = Math.min(data[i], data[i + 1], data[i + 2]);
    const alpha = Math.min(1, (255 - lightest) / 40) * (data[i + 3] / 255);
    if (alpha <= 0) { data[i + 3] = 0; continue; }
    // Remove the white that was blended into anti-aliased edges.
    for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, Math.round((data[i + c] - (1 - alpha) * 255) / alpha)));
    data[i + 3] = Math.round(alpha * 255);
  }
  return sharp(data, { raw: info }).trim();
}

async function main() {
  const [markSource, fullSource] = process.argv.slice(2);
  if (!markSource || !fullSource) throw new Error('Usage: node scripts/build-logos.js <compact-mark-image> <full-logo-image>');
  const mark = await (await transparentWhite(markSource, 512)).png().toBuffer();
  await sharp(mark).resize({ width: 128 }).webp({ quality: 82, alphaQuality: 85 }).toFile(out('images', 'logo-mark.webp'));
  // Larger copy of the mark for the About page introduction.
  await sharp(mark).resize({ width: 400 }).webp({ quality: 88, alphaQuality: 100, exact: true }).toFile(out('images', 'logo-mark-large.webp'));
  await sharp(mark).resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(out('favicon.png'));
  // Pages link the tab icon as srca-icon.png: a name no browser had cached for the old leaf icon. favicon.png serves /favicon.ico.
  await sharp(out('favicon.png')).toFile(out('srca-icon.png'));
  for (const size of [192, 512]) {
    const inner = Math.round(size * 0.8);
    const logo = await sharp(mark).resize(inner, inner, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } }).toBuffer();
    await sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } }).composite([{ input: logo, gravity: 'center' }]).png().toFile(out(`icon-${size}.png`));
    if (size === 192) await sharp(out('icon-192.png')).toFile(out('srca-icon-192.png'));
  }
  const full = await (await transparentWhite(fullSource, 1200)).png().toBuffer();
  await sharp(full).resize({ width: 760 }).webp({ quality: 80, alphaQuality: 85 }).toFile(out('images', 'logo-full.webp'));
  console.log('Logo files written.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
