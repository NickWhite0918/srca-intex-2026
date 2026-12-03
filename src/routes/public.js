const university = require('../university');
const { submitInquiry, inquiryErrors, publicMetrics, publicSites, publicMapSites, publicPhotos } = require('../services');
const islandMap = require('../island-map');
const { rateLimit } = require('../security');
const v = require('../validation');
const content = require('../content');
const pitches = require('../pitches');
const publishing = require('../publishing');
const {businessCopy}=require('../business-copy');
const { slotForFile } = require('../site-sections');
// Views and the wording section (src/site-copy.js) each one uses.
const wordingPages = { home: 'home', about: 'about', work: 'work', initiatives: 'initiatives', map: 'impact', businesses: 'businesses', initiative: 'initiative', pitch: 'pitch', 'pitch-thanks': 'pitch-thanks', involved: 'involved', contact: 'contact', 'thank-you': 'thank-you', accountability: 'accountability', stories: 'stories', story: 'story', 'donate-thanks': 'donate-thanks' };
const { usdFor } = require('../external');
const donations = require('../donations');
const { PRIVACY_NOTICE_VERSION } = require('../privacy');
const fs = require('node:fs');
const path = require('node:path');
// Optional photos: drop consented, compressed WebP files into public/images/ and the pages pick them up.
// Until a file exists, the page shows its illustrated fallback instead of a broken image.
const imageDirectory = path.join(__dirname, '../../public/images');
// A published page photo (src/site-sections.js PHOTO_SLOTS) replaces the bundled file for that slot.
const image = (res, name) => res.locals.sitePhotos?.[slotForFile[name]]?.url || (fs.existsSync(path.join(imageDirectory, name)) ? `/assets/images/${name}` : null);
const giftAmounts = [25, 50, 100, 250];
// Reads the home-page donate box (GET /contact?type=donor&amount=50&frequency=monthly) into a safe, bounded value.
function giftFrom(query) {
  const amount = Number.parseInt(query.amount === 'other' ? query.other_amount : query.amount, 10);
  if (!Number.isFinite(amount) || amount < 1 || amount > 1000000) return null;
  return { amount, frequency: query.frequency === 'monthly' ? 'monthly' : 'once' };
}
// Which named contact (src/content.js contacts) looks after each inquiry type.
const contactKeyFor = type => ({ donor: 'donor', funder: 'donor', university: 'university', business: 'business' })[type] || null;
const givingRangeFor = gift => {
  if (!gift) return '';
  const yearly = gift.amount * (gift.frequency === 'monthly' ? 12 : 1);
  return yearly < 1000 ? 'Under USD 1,000' : yearly <= 10000 ? 'USD 1,000–10,000' : 'Over USD 10,000';
};
// Only known, string-valued fields go back into a re-shown form.
const formFields = ['name', 'email', 'phone', 'organization', 'organization_role', 'country', 'giving_range', 'university_program', 'message', 'newsletter_opt_in', 'sms_opt_in'];
function formValues(body) {
  const values = {};
  formFields.forEach(field => { if (typeof body[field] === 'string') values[field] = body[field].slice(0, 4000); });
  const listOf = (value, allowed) => (Array.isArray(value) ? value : [value]).filter(item => allowed.includes(item));
  values.pillars = listOf(body.pillars, v.pillars);
  values.support_types = listOf(body.support_types, v.supportTypes);
  return values;
}
const contactView = ({ type, values = {}, errors = {}, gift = null, sourcePage = '/contact', opportunity = null }) => ({
  title: 'Contact', content, type, values, errors, gift, sourcePage, opportunity, contactKey: contactKeyFor(type),
  pillars: v.pillars, types: v.types, supportTypes: v.supportTypes, privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
});
// Map markers for the home preview and the impact map: the Honiara team base plus approved sites,
// spread apart where they would overlap.
async function mapData(db) {
  const mapHeadquarters = { ...islandMap.headquarters, position: islandMap.placeOnMap(islandMap.headquarters.lon, islandMap.headquarters.lat) };
  // SRCA's planned pilots (src/content.js) show as "Planned pilot" pins with no results, linked to their card.
  const pilots = content.pilots.items.map((pilot, index) => ({ pilot, index })).filter(({ pilot }) => pilot.map).map(({ pilot, index }) => ({
    slug: null, link: `/businesses#pilot-${index + 1}`, name: pilot.title, kind: 'business', pillar_id: pilot.map.pillar, locality: pilot.map.place,
    summary: pilot.text, is_demo: false, public_latitude: pilot.map.lat, public_longitude: pilot.map.lng, people: 0, visits: 0, entries: 0, as_of: null,
    example_only: true, planned: true }));
  const sites = [...await publicMapSites(db), ...pilots];
  const positions = islandMap.spreadMarkers([mapHeadquarters.position], sites.map(site => islandMap.placeOnMap(site.public_longitude, site.public_latitude)));
  return { mapHeadquarters, mapSites: sites.map((site, index) => ({ ...site, position: positions[index] })) };
}
function mountPublic(app, { db, config, storage, external, stripe }) {
  // Public pages read published page text (src/publishing.js). Signed-in staff can add ?preview=<revision id>
  // to see an unpublished version in place; signed-out visitors never see drafts.
  app.use(async (req, res, next) => {
    if (req.method !== 'GET' || /^\/(admin|api|field|media|login|logout|healthz|readyz)(\/|$)/.test(req.path)) return next();
    try {
      res.locals.preview = await publishing.previewRevision(db, req.user, typeof req.query.preview === 'string' ? req.query.preview : null);
      const site = await publishing.siteForRequest(db, res.locals.preview);
      res.locals.copy = site.copy;
      res.locals.sitePhotos = site.photos;
      res.locals.siteContent = site.content;
      // Fixed page wording (t('page.key', 'Default')) with any published edits applied (src/site-copy.js).
      res.locals.t = (key, text) => site.words[key] ?? text;
      // Routes pass the shared content module to views; swap in the copy with published text applied.
      const render = res.render.bind(res);
      res.render = (view, options = {}, callback) => {
        res.locals.wordingPage = wordingPages[view] || null; // which page's wording the edit-mode banner opens
        return render(view, options.content === content ? { ...options, content: site.content } : options, callback);
      };
      next();
    } catch (error) { next(error); }
  });
  app.get('/', async (req, res) => {
    const { mapHeadquarters, mapSites } = await mapData(db);
    res.render('home', { title: 'Solomon Rise & Care Association', content, giftAmounts, donate: { enabled: stripe.enabled, testMode: stripe.testMode, cancelled: req.query.gift === 'cancelled' }, mapSites, mapHeadquarters, metrics: await publicMetrics(db), heroImage: image(res, 'home-hero.webp'), pillarImages: Object.fromEntries(Object.keys(content.pillars).map(id => [id, image(res, `pillar-${id}.webp`)])) });
  });
  app.get('/privacy', (req, res) => res.render('privacy', { title: 'Privacy', privacyNoticeVersion: PRIVACY_NOTICE_VERSION }));
  app.get('/terms', (req, res) => res.render('terms', { title: 'Terms of use and giving' }));
  app.get('/cookies', (req, res) => res.render('cookies', { title: 'Cookies' }));
  app.get('/about', (req, res) => req.query.view === 'stories' ? storiesPage(req,res) : res.render('about', { title: 'About SRCA', content, aboutImages: { founders: image(res, 'about-founders.webp'), team: image(res, 'about-team.webp'), fieldOfficers: image(res, 'about-field-officers.webp') } }));
  async function accountabilityPage(req,res) { return res.render('accountability', { title: 'Accountability', content, metrics: await publicMetrics(db), banner: image(res, 'accountability-banner.webp') }); }
  app.get('/accountability', accountabilityPage);
  app.get('/our-work', async (req, res) => req.query.view === 'businesses' ? businessesPage(req,res) : res.render('work', { title: 'Our work', content, pillars: await db('pillars').select('*'), pillarImages: Object.fromEntries(Object.keys(content.pillars).map(id => [id, image(res, `work-${id}.webp`) || image(res, `pillar-${id}.webp`)])), repairImages: { before: image(res, 'repair-before.webp'), after: image(res, 'repair-after.webp') } }));
  app.get('/our-work/:pillar', async (req, res) => {
    const pillar = await db('pillars').where({ id: req.params.pillar }).first();
    if (!pillar) return res.status(404).render('message', { title: 'Pillar not found', message: 'Choose a pillar from Our work.' });
    res.render('initiatives', { title: pillar.name, content, description: 'Projects and approved results from this pillar.', pillarContent: content.pillars[pillar.id], pillarId: pillar.id, sponsorDonate: { enabled: stripe.enabled, testMode: stripe.testMode }, initiatives: await db('initiatives').where({ pillar_id: pillar.id, active: true }).then(async rows=>{const profiles=await publishing.businessProfiles(db,res.locals.preview);return rows.map(row=>row.kind==='business'?{...row,...businessCopy(row,profiles[row.id])}:row);}), metrics: await publicMetrics(db, pillar.id) });
  });
  async function businessesPage(req,res) {
    const businesses = await db('initiatives').where({ kind: 'business', active: true }).orderBy('name');
    const profiles = await publishing.businessProfiles(db, res.locals.preview);
    // Each business shows its single latest approved report (a snapshot, never a sum of reports).
    for (const business of businesses) {
      Object.assign(business,businessCopy(business,profiles[business.id]));
      business.latest = await db('field_entries').where({ initiative_id: business.id, status: 'approved', is_demo:false, entry_type: 'business_metrics' }).orderByRaw("coalesce(reporting_month,to_char(occurred_on,'YYYY-MM')) DESC").orderBy('occurred_on', 'desc').orderBy('reviewed_at', 'desc').first();
    }
    // Public pages never wait on the rate service: they use today's cached rate, or show SBD only.
    const rate = await external.rate();
    businesses.forEach(business => { if (business.latest) business.latest.revenueUsd = usdFor(business.latest.monthly_revenue, rate); });
    res.render('businesses', { title: 'Businesses', content, businesses, banner: image(res, 'business-banner.webp'), rate });
  }
  app.get('/businesses', businessesPage);
  const pitchView = (values = {}, errors = {}) => ({ title: 'Pitch a business idea', content, values, errors, provinces: pitches.PROVINCES, stages: pitches.STAGES, privacyNoticeVersion: PRIVACY_NOTICE_VERSION });
  app.get('/businesses/pitch', (req, res) => res.render('pitch', pitchView()));
  app.post('/businesses/pitch', rateLimit(db, config, 'pitch', 5), async (req, res) => {
    const body = req.body || {};
    if (!body.website) {
      const { errors } = pitches.readPitch(body);
      if (Object.keys(errors).length) {
        const values = {};
        ['submitter_name', 'phone', 'email', 'province', 'community', 'title', 'idea', 'customers', 'needs', 'startup_cost_sbd', 'jobs_estimate', 'stage', 'pillar_id', 'experience']
          .forEach(field => { if (typeof body[field] === 'string') values[field] = body[field].slice(0, 2000); });
        return res.status(400).render('pitch', pitchView(values, errors));
      }
    }
    const result = await pitches.submitPitch(db, body);
    res.redirect(303, result.reference ? `/businesses/pitch/thank-you?ref=${result.reference}` : '/businesses/pitch/thank-you');
  });
  app.get('/businesses/pitch/thank-you', (req, res) => res.render('pitch-thanks', { title: 'Idea received', content, reference: /^BP-[A-Z2-9]{6}$/.test(req.query.ref || '') ? req.query.ref : null }));
  app.get('/initiatives/:slug', async (req, res) => {
    const initiative = await db('initiatives').where({ slug: req.params.slug, active: true }).first();
    if (!initiative) return res.status(404).render('message', { title: 'Project not found', message: 'Choose a project from Our work.' });
    const latest = await db('field_entries').where({ initiative_id: initiative.id, status: 'approved', is_demo:false, entry_type: 'business_metrics' }).orderByRaw("coalesce(reporting_month,to_char(occurred_on,'YYYY-MM')) DESC").orderBy('occurred_on', 'desc').orderBy('reviewed_at', 'desc').first();
    const profile = (await publishing.businessProfiles(db, res.locals.preview))[initiative.id];
    Object.assign(initiative,businessCopy(initiative,profile));
    const rate = await external.rate();
    res.render('initiative', { title: initiative.name, initiative, latest, description: initiative.description, rate, revenueUsd: latest ? usdFor(latest.monthly_revenue, rate) : '' });
  });
  app.get('/impact-map', async (req, res) => {
    if(req.query.view === 'accountability') return accountabilityPage(req,res);
    const { mapHeadquarters, mapSites } = await mapData(db);
    const sites = await publicSites(db);
    const photos = await publicPhotos(db);
    // Newest approved, consented photo for each site (publicPhotos is newest first).
    const sitePhotos = {};
    photos.forEach(photo => { sitePhotos[photo.slug] ||= photo; });
    const pillarResults = await Promise.all(Object.keys(content.pillars).map(async id => ({ id, metrics: await publicMetrics(db, id), sites: sites.filter(site => site.pillar_id === id).length })));
    res.render('map', { title: 'Impact', content, stories: (await publishing.publishedStories(db)).slice(0, 3), banner: image(res, 'impact-banner.webp'), mapHeadquarters, mapSites, sites, sitePhotos, photos: photos.slice(0, 8), metrics: await publicMetrics(db), pillarResults });
  });
  // Online gifts (src/donations.js): send the visitor to Stripe Checkout. Without Stripe configured, or if
  // Stripe can't be reached, the gift falls back to the prefilled donor inquiry so nobody hits a dead end.
  app.post('/donate', rateLimit(db, config, 'donate', 10), async (req, res) => {
    // Sponsorship prices come from the published content (staff can change them), loaded here because page-copy
    // loading only runs for page views.
    const gift = donations.readGift(req.body, req.body?.sponsor !== undefined ? (await publishing.siteForRequest(db)).content : content);
    if (!gift) return res.status(400).render('message', { title: req.body?.sponsor !== undefined ? 'Choose what to sponsor' : 'Choose an amount', message: req.body?.sponsor !== undefined ? 'That sponsorship isn’t available. Choose one from Get involved.' : 'Choose a gift amount between $1 and $1,000,000, then try again.' });
    const fallback = `/contact?type=donor&amount=${gift.amount}&frequency=${gift.frequency}${gift.focus ? `&pillar=${gift.focus.id}` : ''}`;
    if (!stripe.enabled) return res.redirect(303, fallback);
    try {
      const session = await stripe.createCheckout({ gift, origin: config.origin });
      if (!/^https:\/\/checkout\.stripe\.com\//.test(session.url || '')) throw new Error('unexpected checkout url');
      res.redirect(303, session.url);
    } catch (error) {
      console.error(JSON.stringify({ event: 'stripe.checkout_failed', type: error.stripeType || error.name }));
      res.redirect(303, `${fallback}&payment=unavailable`);
    }
  });
  app.get('/donate/thank-you', async (req, res) => {
    let session = null, gift = null;
    try {
      if (stripe.enabled && typeof req.query.session_id === 'string') session = await stripe.getCheckout(req.query.session_id);
      gift = session ? await donations.recordDonation(db, session) : null;
    } catch (error) { if (error.stripeType) console.error(JSON.stringify({ event: 'stripe.confirm_failed', type: error.stripeType })); }
    res.render('donate-thanks', { title: gift ? 'Thank you for your gift' : 'Gift not confirmed yet', content, gift, testMode: stripe.testMode });
  });
  async function storiesPage(req,res) { return res.render('stories', { title: 'Stories', content, stories: await publishing.publishedStories(db) }); }
  app.get('/stories', storiesPage);
  app.get('/stories/:key', async (req, res) => {
    const story = /^[a-z0-9-]{1,80}$/.test(req.params.key) ? await publishing.publishedStory(db, req.params.key, res.locals.preview) : null;
    if (!story) return res.status(404).render('message', { title: 'Story not found', message: 'Choose a story from the Stories page.' });
    res.render('story', { title: story.title, content, story });
  });
  app.get('/get-involved', (req, res) => res.render('involved', { title: 'Get involved', content, banner: image(res, 'involved-banner.webp'), giftAmounts,
    donate: { enabled: stripe.enabled, testMode: stripe.testMode, cancelled: req.query.gift === 'cancelled' },
    sponsorDonate: { enabled: stripe.enabled, testMode: stripe.testMode, cancelled: req.query.gift === 'sponsor-cancelled' } }));
  app.get('/contact', async (req, res) => {
    // Get involved paths and the home donate box link here with ?type=, &support=, &pillar= and gift details.
    const type = v.types.includes(req.query.type) ? req.query.type : 'other';
    const gift = giftFrom(req.query);
    const values = {
      support_types: v.supportTypes.includes(req.query.support) ? [req.query.support] : gift ? ['funding'] : [],
      pillars: v.pillars.includes(req.query.pillar) ? [req.query.pillar] : [],
      giving_range: givingRangeFor(gift),
      message: gift ? `I'd like to give $${gift.amount.toLocaleString('en-US')}${gift.frequency === 'monthly' ? ' every month.' : ' as a one-time gift.'}` : '',
    };
    // A university team applying for a problem on the board (/university-projects).
    const opportunity = type === 'university' && /^[0-9a-f-]{36}$/i.test(req.query.opportunity || '') ? (await university.openOpportunities(db)).find(o => o.id === req.query.opportunity) || null : null;
    if (opportunity && !values.message) values.message = `We'd like to apply to work on "${opportunity.title}".`;
    res.render('contact', contactView({ type, values, gift, opportunity }));
  });
  app.post('/inquiries', rateLimit(db, config, 'inquiry', 10), async (req, res) => {
    const body = req.body || {};
    const type = v.types.includes(body.type) ? body.type : 'other';
    if (!body.website) {
      const errors = inquiryErrors(body);
      if (Object.keys(errors).length) {
        const source = typeof body.source_page === 'string' && body.source_page.startsWith('/') && !body.source_page.startsWith('//') ? body.source_page.slice(0, 200) : '/contact';
        const opportunity = type === 'university' && /^[0-9a-f-]{36}$/i.test(body.opportunity || '') ? (await university.openOpportunities(db)).find(o => o.id === body.opportunity) || null : null;
        return res.status(400).render('contact', contactView({ type, values: formValues(body), errors, sourcePage: source, opportunity }));
      }
    }
    const saved = await submitInquiry(db, body);
    if (saved.id && body.opportunity) await university.applyFromInquiry(db, saved.id, String(body.opportunity));
    res.redirect(303, `/contact/thank-you?type=${type}`);
  });
  app.get('/contact/thank-you', (req, res) => {
    const type = v.types.includes(req.query.type) ? req.query.type : 'other';
    const key = contactKeyFor(type);
    res.render('thank-you', { title: 'Thank you', content, person: key ? res.locals.siteContent.contacts[key] : null });
  });
  // Published page photos (and, for signed-in staff, unpublished ones for preview). Stored privately like field photos.
  app.get('/site-photo/:id', async (req, res) => {
    const revision = await publishing.photoRevision(db, req.user, req.params.id);
    if (!revision?.fields?.object_key) return res.sendStatus(404);
    res.type('webp').set('Cache-Control', req.user ? 'no-store' : 'public, max-age=300').send(await storage.get(revision.fields.object_key));
  });
  app.get('/media/:id', async (req, res) => {
    if (!/^[a-f0-9-]{36}$/i.test(req.params.id)) return res.sendStatus(404);
    const approved = (await publicPhotos(db, req.params.id)).length > 0;
    if (!approved) return res.sendStatus(404);
    const asset = await db('entry_assets').where({ id: req.params.id }).first();
    res.type('webp').set('Cache-Control', 'no-store').send(await storage.get(asset.object_key));
  });
}
module.exports = { mountPublic };
