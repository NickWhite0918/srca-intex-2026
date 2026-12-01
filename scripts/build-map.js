// Builds public/images/solomon-islands.svg from province outlines.
// Usage: node scripts/build-map.js <geoBoundaries-SLB-ADM1_simplified.geojson>
// Source data: geoBoundaries SLB ADM1 (Natural Earth, public domain), https://www.geoboundaries.org
// The output is a static, styled SVG (no map service, no tiles); markers are added by the page.
const fs = require('node:fs');
const path = require('node:path');
const { WIDTH, HEIGHT, INSET, project } = require('../src/island-map');

const labels = [
  ['CHOISEUL', 156.95, -6.75], ['WESTERN', 156.5, -8.4], ['ISABEL', 159.1, -7.75], ['CENTRAL', 159.55, -8.8],
  ['GUADALCANAL', 160.2, -9.75], ['MALAITA', 161.55, -8.55], ['MAKIRA', 160.85, -10.5], ['RENNELL & BELLONA', 160.2, -11.98],
];

function ringToPath(ring) {
  let d = '', last = '';
  for (const [lon, lat] of ring) {
    const { x, y } = project(lon, lat);
    const point = `${x.toFixed(1)} ${y.toFixed(1)}`;
    if (point === last) continue;
    d += (d ? 'L' : 'M') + point;
    last = point;
  }
  return d + 'Z';
}

function main() {
  const source = process.argv[2];
  if (!source) throw new Error('Usage: node scripts/build-map.js <SLB ADM1 GeoJSON file>');
  const geo = JSON.parse(fs.readFileSync(source, 'utf8'));
  const provinces = geo.features.map(feature => {
    const polygons = feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates : [feature.geometry.coordinates];
    const d = polygons.map(polygon => polygon.map(ringToPath).join('')).join('');
    return `<path class="land" d="${d}"><title>${feature.properties.shapeName}</title></path>`;
  });
  const grid = [];
  for (let lon = 156; lon <= 162; lon++) grid.push(`M${project(lon, -6.45).x.toFixed(0)} 0V${HEIGHT}`);
  for (let lat = -7; lat >= -12; lat--) { const a = project(155.3, lat); grid.push(`M0 ${a.y.toFixed(0)}H${WIDTH}`); }
  const text = labels.map(([name, lon, lat]) => { const { x, y } = project(lon, lat); return `<text x="${x.toFixed(0)}" y="${y.toFixed(0)}">${name.replace('&', '&amp;')}</text>`; });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Map of the Solomon Islands">
<style>.grid{fill:none;stroke:#c9d9f1;stroke-width:1;stroke-dasharray:2 6}.land{fill:#d9eed6;stroke:#82b98a;stroke-width:1.1;stroke-linejoin:round}text{font:600 13px system-ui,-apple-system,Segoe UI,sans-serif;letter-spacing:.14em;fill:#6d7f9c;text-anchor:middle}.inset{fill:#e2ecfb;stroke:#b9cdec;stroke-width:1;stroke-dasharray:4 4}.inset-label{font-size:11px;letter-spacing:.1em;text-anchor:start}</style>
<path class="grid" d="${grid.join('')}"/>
<rect class="inset" x="${INSET.x - 10}" y="${INSET.y - 26}" width="${INSET.width + 2}" height="${INSET.height + 22}" rx="10"/>
<text class="inset-label" x="${INSET.x - 2}" y="${INSET.y - 10}">TEMOTU (≈500 KM EAST)</text>
${provinces.join('\n')}
${text.join('')}
</svg>
`;
  const out = path.join(__dirname, '..', 'public', 'images', 'solomon-islands.svg');
  fs.writeFileSync(out, svg);
  console.log(`Wrote ${out} (${Buffer.byteLength(svg)} bytes)`);
}
main();
