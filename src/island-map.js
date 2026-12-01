// Shared projection for the home-page island map.
// The SVG background (public/images/solomon-islands.svg, built by scripts/build-map.js) and the
// project markers placed on top of it both use project(), so markers always line up with the islands.
// Temotu lies ~500 km east of the main chain, so it is drawn smaller inside an inset box.

const WIDTH = 1000;
const HEIGHT = 734;
const WEST = 155.3, EAST = 163.0, NORTH = -6.45;
const SCALE = WIDTH / (EAST - WEST); // pixels per degree (near the equator, so no latitude correction is needed)
const INSET = { minLon: 165.6, north: -9.75, scale: 0.42, x: 818, y: 594, width: 172, height: 132 };

function project(lon, lat) {
  if (lon >= INSET.minLon) {
    return {
      x: INSET.x + (lon - INSET.minLon) * SCALE * INSET.scale,
      y: INSET.y + (INSET.north - lat) * SCALE * INSET.scale,
    };
  }
  return { x: (lon - WEST) * SCALE, y: (NORTH - lat) * SCALE };
}

// Position as percentages of the map box, for absolutely positioned HTML markers.
function placeOnMap(lon, lat) {
  const { x, y } = project(Number(lon), Number(lat));
  return { left: +(x / WIDTH * 100).toFixed(2), top: +(y / HEIGHT * 100).toFixed(2) };
}

// Nudges markers that would overlap (for example several projects in Honiara) into a small ring around
// their true spot, so each stays clickable. `fixed` points (the team base) never move.
function spreadMarkers(fixed, positions, minGap = 5.5) {
  const placed = [...fixed];
  return positions.map(original => {
    let position = original;
    for (let attempt = 0; placed.some(p => Math.hypot(p.left - position.left, (p.top - position.top) * HEIGHT / WIDTH) < minGap) && attempt < 24; attempt++) {
      const angle = attempt * 2.4, radius = minGap * (1 + Math.floor(attempt / 6) * 0.8);
      position = { left: +(original.left + Math.cos(angle) * radius).toFixed(2), top: +(original.top + Math.sin(angle) * radius * WIDTH / HEIGHT).toFixed(2) };
    }
    placed.push(position);
    return position;
  });
}

// SRCA's base, from the client deck ("A local team based in Honiara").
const headquarters = { name: 'SRCA team base', locality: 'Honiara, Guadalcanal', lon: 159.96, lat: -9.43 };

module.exports = { WIDTH, HEIGHT, INSET, project, placeOnMap, spreadMarkers, headquarters };
