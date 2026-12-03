// Labeled example projects and businesses so the Impact map shows where each kind of SRCA work happens before
// real field reports are approved. Every record is flagged as an example (is_demo), named "Example …", and shown
// on the map with an Example label and no results; public counters still count only approved reports.
// Staff delete them in Site content → Projects and businesses once SRCA's real projects are in (no history, so
// deleting is allowed). Map points are general town locations, never anyone's home.
const EXAMPLES = [
  ['10000000-0000-4000-8000-000000000101', 'example-solar-charging-kiosk', 'Example solar charging kiosk', 'business', 'job-creation', 'Auki, Malaita', -8.768, 160.703,
    'Example of a village solar kiosk: phone charging, power bank and lantern rentals, and lanterns paid in weekly installments. Two local jobs.'],
  ['10000000-0000-4000-8000-000000000102', 'example-ice-for-fishers', 'Example ice and cold box for fishers', 'business', 'job-creation', 'Gizo, Western Province', -8.103, 156.842,
    'Example of a solar freezer at the wharf that makes ice and rents cold boxes so fishers can sell their catch fresh.'],
  ['10000000-0000-4000-8000-000000000103', 'example-uniform-sewing-group', 'Example school uniform sewing group', 'business', 'job-creation', 'Tenaru, Guadalcanal', -9.411, 160.096,
    'Example of mothers sewing school uniforms for nearby primary schools, paid in term installments.'],
  ['10000000-0000-4000-8000-000000000104', 'example-rainwater-tanks', 'Example rainwater tank installs', 'project', 'basic-needs', 'White River, Honiara', -9.418, 159.917,
    'Example of fitting gutters, rainwater tanks and simple filters for households that now carry or buy water.'],
  ['10000000-0000-4000-8000-000000000105', 'example-seedling-nursery', 'Example vegetable seedling nursery', 'business', 'job-creation', 'Kirakira, Makira', -10.455, 161.92,
    'Example of a small nursery raising vegetable and fruit-tree seedlings for families and school gardens.'],
  ['10000000-0000-4000-8000-000000000106', 'example-school-fees-buala', 'Example school-fee support', 'project', 'education', 'Buala, Isabel', -8.145, 159.592,
    'Example of paying school fees and supplies so children in Isabel can stay in school through Form 7.'],
  ['10000000-0000-4000-8000-000000000107', 'example-wash-station-lata', 'Example W.A.S.H. stations', 'project', 'basic-needs', 'Lata, Temotu', -10.725, 165.831,
    'Example of a water tank, toilet, shower and sink built at a member\'s home for safe water and sanitation.'],
];
const q = value => `'${String(value).replace(/'/g, "''")}'`;
exports.up = async db => db.raw(`
  INSERT INTO initiatives (id, slug, name, kind, pillar_id, summary, locality, public_latitude, public_longitude, is_demo, active) VALUES
  ${EXAMPLES.map(([id, slug, name, kind, pillar, locality, lat, lng, summary]) => `(${[id, slug, name, kind, pillar, summary, locality].map(q).join(', ')}, ${Number(lat)}, ${Number(lng)}, true, true)`).join(',\n  ')}
  ON CONFLICT DO NOTHING;
`);
// Only removes examples nothing refers to; anything with history stays.
exports.down = async db => db.raw(`DELETE FROM initiatives i WHERE i.id IN (${EXAMPLES.map(e => q(e[0])).join(', ')}) AND i.is_demo
  AND NOT EXISTS (SELECT 1 FROM field_entries e WHERE e.initiative_id = i.id);`);
module.exports.EXAMPLES = EXAMPLES;
