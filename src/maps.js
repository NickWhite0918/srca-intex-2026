function fieldMap(entry) {
  if (entry.latitude === null || entry.longitude === null) return null;
  const lat = Number(entry.latitude), lon = Number(entry.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const bounds = [Math.max(-180, lon - 0.015), Math.max(-90, lat - 0.01), Math.min(180, lon + 0.015), Math.min(90, lat + 0.01)].map(n => n.toFixed(6));
  return 'https://www.openstreetmap.org/export/embed.html?' + new URLSearchParams({ bbox: bounds.join(','), layer: 'mapnik', marker: `${lat},${lon}` });
}
module.exports = { fieldMap };
