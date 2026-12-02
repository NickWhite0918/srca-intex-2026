// What staff can edit on the public site (used by src/publishing.js and /admin/content).
//
// Text sections: each field either is plain page copy (heading/lead shown through `copy[...]` in views), or has
// a `path` into src/content.js. Published values replace that part of the content object for the request, so
// views keep reading `content.…` and show the default text until staff publish a change.
// Photo slots: each one replaces a file in public/images and, through `alt`, the alt text in content.photos.
const content = require('./content');
const { wordingSections } = require('./site-copy');

const get = (object, path) => path.reduce((value, key) => (value == null ? undefined : value[key]), object);
const text = (name, label, max, extra = {}) => ({ name, label, max, ...extra });
const long = (name, label, max, extra = {}) => text(name, label, max, { long: true, ...extra });

// [key, group, label, public path, fields]
const definitions = [
  ['home-hero', 'Page introductions', 'Home · Opening', '/', [text('heading', 'Heading', 120, { default: 'Opportunity starts with people.' }), long('lead', 'Introduction', 600, { default: content.organization.mission })]],
  ['about-intro', 'Page introductions', 'About · Introduction', '/about', [text('heading', 'Heading', 120, { default: 'Bridging the gap between need and opportunity.' }), long('lead', 'Introduction', 600, { default: content.organization.mission })]],
  ['work-intro', 'Page introductions', 'Our work · Introduction', '/our-work', [long('lead', 'Introduction', 600, { default: 'Education, clean water and shelter, and job creation reinforce one another. Keep scrolling to see what each one includes.' })]],
  ['impact-intro', 'Page introductions', 'Impact · Introduction', '/impact-map', [text('heading', 'Heading', 120, { default: 'Results you can see, island by island.' }), long('lead', 'Introduction', 600, { default: 'Every number and point on this page comes from field work our staff have recorded and approved. Nothing is counted until it’s checked.' })]],
  ['businesses-intro', 'Page introductions', 'Businesses · Introduction', '/businesses', [text('heading', 'Heading', 120, { default: 'Work that opens doors.' }), long('lead', 'Introduction', 600, { default: 'About 9,000 young Solomon Islanders look for work each year, but only about 2,100 formal jobs are created. We’re building jobs, skills and businesses, and we want to hear your ideas.' })]],
  ['involved-intro', 'Page introductions', 'Get involved · Introduction', '/get-involved', [text('heading', 'Heading', 120, { default: 'Your part in a shared future.' }), long('lead', 'Introduction', 600, { default: 'Choose the path that fits you. Each one ends with a short form that goes straight to our team.' })]],
  ['accountability-intro', 'Page introductions', 'Accountability · Introduction', '/accountability', [long('lead', 'Introduction', 600, { default: 'How SRCA is funded, how we decide who to help, and how every result on this site is checked before it’s published.' })]],
];

// Focus areas (Home panels, Our work chapters and each focus-area page). Figures and sources stay in code.
Object.entries(content.pillars).forEach(([id, pillar]) => {
  const at = (...rest) => ['pillars', id, ...rest];
  definitions.push([`focus-${id}`, 'Focus areas', `Focus area · ${pillar.name}`, `/our-work#${id}`, [
    text('heading', 'Heading', 80, { path: at('heading') }),
    long('intro', 'Introduction', 400, { path: at('intro') }),
    long('summary', 'One-line summary', 200, { path: at('summary') }),
    ...pillar.items.flatMap((item, i) => [text(`item${i}_title`, `Item ${i + 1} title`, 80, { path: at('items', i, 'title') }), long(`item${i}_text`, `Item ${i + 1} text`, 500, { path: at('items', i, 'text') })]),
    ...('note' in pillar ? [long('note', 'Note', 300, { path: at('note') })] : []),
    text('stat_value', 'Headline figure', 20, { path: at('stat', 'value') }),
    text('stat_label', 'Headline figure label', 120, { path: at('stat', 'label') }),
    text('source', 'Source of the figures', 200, { path: at('source') }),
  ]]);
});

// Get involved paths.
content.involvement.forEach((route, index) => {
  const at = (...rest) => ['involvement', index, ...rest];
  definitions.push([`involved-${route.id}`, 'Get involved', `Get involved · ${route.label}`, '/get-involved', [
    text('heading', 'Heading', 80, { path: at('heading') }),
    long('intro', 'Introduction', 400, { path: at('intro') }),
    ...route.ways.flatMap((way, i) => [text(`way${i}_title`, `Way ${i + 1} title`, 80, { path: at('ways', i, 'title') }), long(`way${i}_text`, `Way ${i + 1} text`, 300, { path: at('ways', i, 'text') })]),
    text('cta_label', 'Main button', 60, { path: at('cta', 'label') }),
    ...(route.secondary ? [text('secondary_label', 'Second link', 60, { path: at('secondary', 'label') })] : []),
  ]]);
});

// Contact teams (Get involved and Contact). A name and email are optional, as in src/content.js.
definitions.push(['contact-teams', 'About and contacts', 'Contact teams', '/contact', Object.keys(content.contacts).flatMap(key => [
  text(`${key}_team`, `${content.contacts[key].role}: team name`, 80, { path: ['contacts', key, 'team'] }),
  text(`${key}_name`, `${content.contacts[key].role}: person's name`, 80, { path: ['contacts', key, 'name'], optional: true, hint: 'Optional. Only a real, approved person.' }),
  text(`${key}_email`, `${content.contacts[key].role}: email`, 254, { path: ['contacts', key, 'email'], optional: true, email: true }),
  text(`${key}_helps`, `${content.contacts[key].role}: helps with`, 200, { path: ['contacts', key, 'helpsWith'] }),
])]);

// Sponsor a need: titles, descriptions and amounts (whole US dollars, checked as amounts).
definitions.push(['sponsorships', 'Giving', 'Sponsor a need', '/get-involved#sponsor', [
  text('heading', 'Heading', 80, { path: ['sponsorships', 'heading'] }),
  long('intro', 'Introduction', 300, { path: ['sponsorships', 'intro'] }),
  long('note', 'Note under the options', 200, { path: ['sponsorships', 'note'], optional: true, hint: 'Leave empty once SRCA has confirmed the amounts.' }),
  ...content.sponsorships.options.flatMap((option, i) => [
    text(`option${i}_title`, `Option ${i + 1} title`, 60, { path: ['sponsorships', 'options', i, 'title'] }),
    text(`option${i}_amount`, `Option ${i + 1} amount (US dollars)`, 7, { path: ['sponsorships', 'options', i, 'amount'], amount: true, hint: 'Whole dollars, for example 150. Visitors pay exactly this amount.' }),
    long(`option${i}_text`, `Option ${i + 1} what it pays for`, 240, { path: ['sponsorships', 'options', i, 'text'] }),
    long(`option${i}_basis`, `Option ${i + 1} how the amount was set`, 240, { path: ['sponsorships', 'options', i, 'basis'], optional: true }),
  ]),
]]);

definitions.push(['accountability-foundation', 'Accountability', 'Accountability · Founders’ foundation filings', '/accountability#docs-heading', [
  text('title', 'Title', 120, { path: ['accountability', 'foundation', 'title'] }),
  long('text', 'What the filings show', 500, { path: ['accountability', 'foundation', 'text'], hint: 'Say only what the filings show. They are the Lindleys’ foundation’s returns, not SRCA’s accounts.' }),
]]);

definitions.push(['about-founders', 'About and contacts', 'About · Founders', '/about', [
  text('names', 'Names', 120, { path: ['founders', 'names'] }),
  long('summary', 'Summary', 600, { path: ['founders', 'summary'] }),
  long('detail', 'More about them', 800, { path: ['founders', 'detail'] }),
]]);

definitions.push(['accountability-oversight', 'Accountability', 'Accountability · Funding and oversight', '/accountability', content.accountability.oversight.flatMap((row, i) => [
  text(`row${i}_title`, `Row ${i + 1} title`, 80, { path: ['accountability', 'oversight', i, 'title'] }),
  long(`row${i}_text`, `Row ${i + 1} text`, 400, { path: ['accountability', 'oversight', i, 'text'] }),
])]);

// Figures, lists and facts from src/content.js. Figures are SRCA's reported numbers: edit them with their source.
const list = (prefix, label, items, at, parts) => items.flatMap((item, i) => parts.map(([part, partLabel, max, isLong]) => (isLong ? long : text)(`${prefix}${i}_${part}`, `${label} ${i + 1}: ${partLabel}`, max, { path: [...at, i, part] })));
definitions.push(['glance-figures', 'Figures and facts', 'At a glance figures', '/', [
  ...list('stat', 'Figure', content.glance.stats, ['glance', 'stats'], [['value', 'number', 20], ['label', 'label', 120]]),
  text('source', 'Source', 200, { path: ['glance', 'source'] }),
]]);
definitions.push(['about-facts', 'About and contacts', 'About · Mission and facts', '/about', [
  long('mission', 'Mission', 400, { path: ['organization', 'mission'] }),
  ...list('fact', 'Fact', content.organization.facts, ['organization', 'facts'], [['title', 'title', 80], ['text', 'text', 400, true]]),
]]);
definitions.push(['country-facts', 'Figures and facts', 'About · Solomon Islands facts', '/about', [
  ...list('stat', 'Figure', content.country.stats, ['country', 'stats'], [['value', 'number', 20], ['label', 'label', 120]]),
  ...list('event', 'Timeline', content.country.history, ['country', 'history'], [['year', 'year', 20], ['event', 'event', 120]]),
  long('issues', 'Challenges', 600, { path: ['country', 'issues'] }),
  text('source', 'Sources', 300, { path: ['country', 'source'] }),
]]);
definitions.push(['home-quote', 'Figures and facts', 'Home · Quote', '/', [long('text', 'Quote', 300, { path: ['quote', 'text'] }), text('author', 'Who said it', 120, { path: ['quote', 'author'] })]]);
definitions.push(['business-model', 'Businesses', 'Businesses · Our model', '/businesses', list('step', 'Step', content.businessModel, ['businessModel'], [['title', 'title', 80], ['text', 'text', 400, true]])]);
definitions.push(['business-pilots', 'Businesses', 'Businesses · Pilots', '/businesses', [
  long('intro', 'Introduction', 300, { path: ['pilots', 'intro'] }),
  ...list('pilot', 'Pilot', content.pilots.items, ['pilots', 'items'], [['label', 'tag', 40], ['title', 'title', 80], ['text', 'text', 500, true]]),
  text('source', 'Source', 300, { path: ['pilots', 'source'] }),
]]);
definitions.push(['pitch-ideas', 'Businesses', 'Businesses · Example pitch ideas', '/businesses#pitch', content.pitchIdeas.map((idea, i) => text(`idea${i}`, `Idea ${i + 1}`, 60, { path: ['pitchIdeas', i] }))]);
definitions.push(['accountability-details', 'Accountability', 'Accountability · Registration, review steps and lists', '/accountability', [
  text('reg_number', 'Registration number', 40, { path: ['accountability', 'registration', 'number'] }),
  text('reg_act', 'Registered under', 80, { path: ['accountability', 'registration', 'act'] }),
  ...list('step', 'Review step', content.accountability.path, ['accountability', 'path'], [['title', 'title', 80], ['text', 'text', 300, true]]),
  ...content.accountability.village.map((step, i) => long(`village${i}`, `Village map step ${i + 1}`, 200, { path: ['accountability', 'village', i] })),
  ...content.accountability.priorities.map((item, i) => text(`priority${i}`, `Priority group ${i + 1}`, 60, { path: ['accountability', 'priorities', i] })),
  ...content.accountability.values.map((item, i) => text(`value${i}`, `Core value ${i + 1}`, 60, { path: ['accountability', 'values', i] })),
  text('source', 'Source', 200, { path: ['accountability', 'source'] }),
]]);
// Fixed wording in the page templates, found automatically (src/site-copy.js).
definitions.push(...wordingSections());

const SECTIONS = Object.freeze(Object.fromEntries(definitions.map(([key, group, label, path, fields, extra]) => [key, Object.freeze({
  key, group, label, path, ...extra,
  fields: Object.freeze(fields.map(f => Object.freeze({ ...f, default: f.default ?? get(content, f.path) ?? '' }))),
})])));

// Page photos: file in public/images, size it is resized to, the content.photos entry for its alt text, and
// where it appears.
const photo = (key, label, file, width, height, altKey, path) => [key, Object.freeze({ key, label, file, width, height, altKey, path })];
const PHOTO_SLOTS = Object.freeze(Object.fromEntries([
  photo('home-hero', 'Home · Banner', 'home-hero.webp', 1600, 1067, 'hero', '/'),
  ...Object.keys(content.pillars).map(id => photo(`pillar-${id}`, `Home · ${content.pillars[id].name} panel`, `pillar-${id}.webp`, 900, 700, id, '/#our-work')),
  ...Object.keys(content.pillars).map(id => photo(`work-${id}`, `Our work · ${content.pillars[id].name} opener`, `work-${id}.webp`, 1600, 1000, `work-${id}`, `/our-work#${id}`)),
  photo('repair-before', 'Our work · Repair before', 'repair-before.webp', 1000, 750, 'repairBefore', '/our-work#basic-needs'),
  photo('repair-after', 'Our work · Repair after', 'repair-after.webp', 1000, 750, 'repairAfter', '/our-work#basic-needs'),
  photo('impact-banner', 'Impact · Banner', 'impact-banner.webp', 1600, 700, 'impactBanner', '/impact-map'),
  photo('business-banner', 'Businesses · Banner', 'business-banner.webp', 1600, 700, 'businessBanner', '/businesses'),
  photo('involved-banner', 'Get involved · Banner', 'involved-banner.webp', 1600, 700, 'involvedBanner', '/get-involved'),
  photo('accountability-banner', 'Accountability · Window photo', 'accountability-banner.webp', 1000, 1250, 'accountabilityBanner', '/accountability'),
  photo('about-founders', 'About · Founders', 'about-founders.webp', 1200, 800, 'founders', '/about'),
  photo('about-team', 'About · Team', 'about-team.webp', 1200, 800, 'team', '/about'),
  photo('about-field-officers', 'About · Field officers', 'about-field-officers.webp', 800, 1000, 'fieldOfficers', '/about'),
]));
const slotForFile = Object.fromEntries(Object.values(PHOTO_SLOTS).map(slot => [slot.file, slot.key]));

// A copy of src/content.js with published text and photo alt text applied (published: { sectionKey: fields },
// photos: { slotKey: { alt } }).
function applyContent(published = {}, photos = {}) {
  const site = structuredClone(content);
  for (const [key, fields] of Object.entries(published)) {
    for (const field of SECTIONS[key]?.fields || []) {
      if (!field.path || !(field.name in fields)) continue;
      const parent = get(site, field.path.slice(0, -1));
      if (parent) parent[field.path.at(-1)] = fields[field.name] === '' && field.optional ? null : fields[field.name];
    }
  }
  for (const [key, value] of Object.entries(photos)) {
    const slot = PHOTO_SLOTS[key];
    if (slot && site.photos[slot.altKey] && value.alt) site.photos[slot.altKey] = { ...site.photos[slot.altKey], alt: value.alt };
  }
  return site;
}

// Published page wording as { 'page.key': text } for res.locals.t.
function wordingFor(published = {}) {
  const words = {};
  for (const section of Object.values(SECTIONS)) {
    if (!section.key.startsWith('copy-') || !published[section.key]) continue;
    section.fields.forEach(field => { if (field.copyKey && typeof published[section.key][field.name] === 'string') words[field.copyKey] = published[section.key][field.name]; });
  }
  return words;
}

module.exports = { SECTIONS, PHOTO_SLOTS, slotForFile, applyContent, wordingFor };
