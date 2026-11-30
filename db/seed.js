const examples = [
  { id: '10000000-0000-4000-8000-000000000001', slug: 'example-learning-project', name: 'Example learning project', pillar_id: 'education', kind: 'project', locality: 'Honiara', public_latitude: -9.43, public_longitude: 159.95, summary: 'Sample project for testing the education workflow. Replace with client-approved content.' },
  { id: '10000000-0000-4000-8000-000000000002', slug: 'example-water-project', name: 'Example water project', pillar_id: 'basic-needs', kind: 'project', locality: 'Guadalcanal', public_latitude: -9.5, public_longitude: 160.1, summary: 'Sample project for testing field visits and approved results.' },
  { id: '10000000-0000-4000-8000-000000000003', slug: 'example-community-business', name: 'Example community business', pillar_id: 'job-creation', kind: 'business', locality: 'Honiara', public_latitude: -9.43, public_longitude: 159.96, summary: 'Sample business for testing employment and revenue reporting.' },
];
async function seed(db) { await db('initiatives').insert(examples).onConflict('id').ignore(); }
module.exports = { seed, examples };
