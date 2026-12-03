// Builds the website photos from SRCA's own photo library (shared by SRCA for use on this site).
// Usage: node scripts/build-photos.js <folder-of-original-photos>
// Originals stay outside the repository. iPhone HEIC files must first be converted to JPEG
// with the same base name (on a Mac: sips -s format jpeg IMG_8953.HEIC --out IMG_8953.jpg).
// Writes compressed, EXIF-rotated WebP files to public/images/. Captions and alt text live in src/content.js.
const path = require('node:path');
const fs = require('node:fs');
const sharp = require('sharp');

const out = name => path.join(__dirname, '..', 'public', 'images', name);
// [source file, output file, width, height (crop to fill), focus, WebP quality (default 72; lower for busy photos)]
// Banners also get a phone-size copy (-800 / -640) that pages offer through srcset, for slow mobile connections.
const photos = [
  ['att.UiJVnUxLEF1zL5r02HqUHISaymgTZj9rLZjY2UYJNfM.JPG', 'home-hero.webp', 1600, 1067],
  ['att.UiJVnUxLEF1zL5r02HqUHISaymgTZj9rLZjY2UYJNfM.JPG', 'home-hero-800.webp', 800, 533],
  ['Education - 1.JPG', 'pillar-education.webp', 900, 700],
  ['WASH Station.JPG', 'pillar-basic-needs.webp', 900, 700, 'attention'],
  ['IMG_8953.jpg', 'pillar-job-creation.webp', 900, 700],
  ['Education - 2.JPG', 'work-education.webp', 1600, 1000],
  ['Water Tank - 3.JPG', 'work-basic-needs.webp', 1600, 1000],
  ['Small business classes.JPG', 'work-job-creation.webp', 1600, 1000],
  ['Home Repair - Before.JPG', 'repair-before.webp', 1000, 750],
  ['Home Repair - After.JPG', 'repair-after.webp', 1000, 750],
  ['EC204BE1-A513-4E1D-B9CA-C657BDBD2599.JPG', 'impact-banner.webp', 1600, 700],
  ['EC204BE1-A513-4E1D-B9CA-C657BDBD2599.JPG', 'impact-banner-800.webp', 800, 350],
  ['IMG_8956.jpg', 'involved-banner.webp', 1600, 700],
  ['IMG_8956.jpg', 'involved-banner-800.webp', 800, 350],
  ['IMG_8957.jpg', 'business-banner.webp', 1600, 700, 'centre', 58],
  ['IMG_8957.jpg', 'business-banner-800.webp', 800, 350, 'centre', 58],
  ['att.WLOJMS-eQR1XUAz_jufJBEx9vQPhBPklcABpA8gPAac.JPG', 'accountability-banner.webp', 1000, 1250, 'centre', 56],
  ['att.WLOJMS-eQR1XUAz_jufJBEx9vQPhBPklcABpA8gPAac.JPG', 'accountability-banner-640.webp', 640, 800, 'centre', 56],
  ['Corey & Janis - 2.jpeg', 'about-founders.webp', 1200, 800],
  ['Office Team.jpg', 'about-team.webp', 1200, 800],
  ['Field Officers.JPG', 'about-field-officers.webp', 800, 1000, 'north'],
];

async function main() {
  const source = process.argv[2];
  if (!source) throw new Error('Usage: node scripts/build-photos.js <folder-of-original-photos>');
  for (const [file, name, width, height, position = 'centre', quality = 72] of photos) {
    const input = path.join(source, file);
    if (!fs.existsSync(input)) throw new Error(`Missing ${input}`);
    const info = await sharp(input).rotate().resize({ width, height, fit: height ? 'cover' : 'inside', position, withoutEnlargement: false })
      .webp({ quality, effort: 5 }).toFile(out(name));
    console.log(`${name}  ${info.width}x${info.height}  ${Math.round(info.size / 1024)} KB`);
  }
}
main().catch(error => { console.error(error.message); process.exit(1); });
