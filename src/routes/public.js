const { submitInquiry, publicMetrics, publicPhotos } = require('../services');
const { rateLimit } = require('../security');
const v = require('../validation');
function mountPublic(app, { db, config, storage }) {
  app.get('/', async (req, res) => res.render('home', { title: 'Solomon Rise & Care Association', metrics: await publicMetrics(db), initiatives: await db('initiatives').where({ active: true }).orderBy('name').limit(3) }));
  const pages = {
    about: ['About SRCA', 'Rooted in community', 'Solomon Rise & Care Association was established in 2025 to serve communities in the Solomon Islands through education, basic human needs, and job creation.'],
    accountability: ['Accountability', 'Trust grows through openness', 'Governance documents, reports, and financial information will be published here after staff review.'],
    privacy: ['Privacy', 'Care for people includes care for their data', 'Inquiry details are used to respond to your request and manage our relationship with you. Newsletter subscription is optional. Field photos require recorded consent; staff can withdraw them from public view. Contact SRCA to request access, correction, or removal. Final organizational contact details and retention periods must be confirmed before launch.'],
  };
  for (const [slug, [title, heading, description]] of Object.entries(pages)) app.get(`/${slug}`, (req, res) => res.render('page', { title, heading, description }));
  app.get('/our-work', async (req, res) => res.render('work', { title: 'Our work', pillars: await db('pillars').select('*') }));
  app.get('/our-work/:pillar', async (req, res) => {
    const pillar = await db('pillars').where({ id: req.params.pillar }).first();
    if (!pillar) return res.status(404).render('message', { title: 'Pillar not found', message: 'Choose a pillar from Our work.' });
    res.render('initiatives', { title: pillar.name, description: 'Projects and approved results from this pillar.', initiatives: await db('initiatives').where({ pillar_id: pillar.id, active: true }), metrics: await publicMetrics(db, pillar.id) });
  });
  app.get('/businesses', async (req, res) => res.render('initiatives', { title: 'Our businesses', description: 'Creating opportunities to learn, earn, and grow.', initiatives: await db('initiatives').where({ kind: 'business', active: true }), metrics: null }));
  app.get('/initiatives/:slug', async (req, res) => {
    const initiative = await db('initiatives').where({ slug: req.params.slug, active: true }).first();
    if (!initiative) return res.status(404).render('message', { title: 'Project not found', message: 'Choose a project from Our work.' });
    const latest = await db('field_entries').where({ initiative_id: initiative.id, status: 'approved', entry_type: 'business_metrics' }).orderBy('occurred_on', 'desc').orderBy('reviewed_at', 'desc').first();
    res.render('initiative', { title: initiative.name, initiative, latest });
  });
  app.get('/impact-map', async (req, res) => {
    const initiatives = await db('initiatives as i').where({ 'i.active': true }).whereExists(db('field_entries as e').whereRaw('e.initiative_id = i.id').where('e.status', 'approved')).select('i.*');
    res.render('map', { title: 'Impact map', initiatives });
  });
  app.get('/get-involved', (req, res) => res.render('involved', { title: 'Get involved' }));
  app.get('/university-projects', (req, res) => res.render('page', { title: 'University project board', heading: 'Bring your learning to real problems', description: 'Open university projects, applications, scoring, and milestone reporting will appear here as the team completes this workflow.' }));
  app.get('/contact', (req, res) => res.render('contact', { title: 'Contact', type: v.types.includes(req.query.type) ? req.query.type : 'other', sourcePage: '/contact', pillars: v.pillars, types: v.types, supportTypes: v.supportTypes }));
  app.post('/inquiries', rateLimit(db, config, 'inquiry', 10), async (req, res) => { await submitInquiry(db, req.body); res.redirect(303, '/contact/thank-you'); });
  app.get('/contact/thank-you', (req, res) => res.render('message', { title: 'Thank you', message: 'Your inquiry has been received. Our staff can now review and respond to it.' }));
  app.get('/media/:id', async (req, res) => {
    if (!/^[a-f0-9-]{36}$/i.test(req.params.id)) return res.sendStatus(404);
    const approved = (await publicPhotos(db, req.params.id)).length > 0;
    if (!approved) return res.sendStatus(404);
    const asset = await db('entry_assets').where({ id: req.params.id }).first();
    res.type('webp').set('Cache-Control', 'no-store').send(await storage.get(asset.object_key));
  });
}
module.exports = { mountPublic };
