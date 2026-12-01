// Public page copy for Home, About, Our work and Accountability.
// Source: "Solomon Rise & Care - BYU IS Students" briefing deck (SR&C program data, November 2026).
// Kept in one module so every page quotes the same figures. These are organisation-reported
// baseline figures, shown with their source and date; they are separate from the live counters,
// which come only from approved field entries (see publicMetrics in services.js).
// When the site-management feature (drafts/publishing) lands, this copy should move into the database.

const programSource = 'SR&C program data, November 2026';

const organization = {
  mission: 'Uplift families in the Solomon Islands by bridging the gap between need and opportunity, with dignity, faith and self-reliance.',
  facts: [
    { title: 'Who we serve', text: 'Members of The Church of Jesus Christ of Latter-day Saints in the Solomon Islands, and others in the community when Church leaders direct.' },
    { title: 'How needs are found', text: 'Local Church leaders, Relief Society sisters and ministering visits identify the families most in need.' },
    { title: "How it's run", text: 'A local team based in Honiara. Funded mainly by Orchard Charities to date, with plans to grow our donor base over time and generate revenue.' },
  ],
};

const glance = {
  source: programSource,
  stats: [
    { value: '977', label: 'children kept in school through school fees' },
    { value: '105', label: 'WASH stations built, serving 450+ people' },
    { value: '110', label: 'local employees' },
    { value: '65', label: 'widows and single mothers receiving food support' },
    { value: '600+', label: 'microloans provided to start small businesses' },
  ],
};

const pillars = {
  education: {
    number: '01',
    name: 'Education',
    heading: 'Room to learn.',
    summary: 'Paying school fees and providing essentials so children can stay in school.',
    stat: { value: '977', label: 'children and youth in school this year' },
    intro: 'In the Solomon Islands, families pay school fees. Without help, many children simply can’t attend.',
    items: [
      { title: 'School fees', text: 'Nursery through Form 7, the local equivalent of K–12.' },
      { title: 'Church funds', text: 'An authorized provider of Church P-13 education funds.' },
      { title: 'Essentials', text: 'Uniforms, books and supplies for families with no income.' },
      { title: 'Mentoring', text: 'Encouraging both academic and spiritual growth.' },
    ],
    source: programSource,
  },
  'basic-needs': {
    number: '02',
    name: 'Clean water & shelter',
    heading: 'A stronger foundation.',
    summary: 'Clean water, safe homes and food for the families who need them most.',
    stat: { value: '105', label: 'WASH stations built, serving 450+ people' },
    intro: 'Each WASH station built at a member’s home includes a water tank, toilet, shower and sink, giving families safe water and sanitation.',
    items: [
      { title: 'Clean water', text: '105 WASH stations built at members’ homes, serving 450+ people with safe water and sanitation.' },
      { title: 'Home repairs', text: 'Fixing and rebuilding homes for widows, the elderly and single parents.' },
      { title: 'Disaster-ready homes', text: 'Reinforcing homes against cyclones and other disasters.' },
      { title: 'Food support', text: '65 widows and single mothers receive food: those with no way to earn a living and no family to help.' },
    ],
    note: 'Local SR&C crews do the building, so this work also creates jobs.',
    source: programSource,
  },
  'job-creation': {
    number: '03',
    name: 'Job creation',
    heading: 'Work that opens doors.',
    summary: 'A job first, then a business: building skills through steady local work.',
    stat: { value: '110', label: 'local employees, including many local priesthood leaders' },
    intro: 'About 9,000 young Solomon Islanders enter the job market each year, but only about 2,100 formal jobs are created.',
    items: [
      { title: 'Local employment', text: '110 local employees, all members of the Church, including many local priesthood leaders.' },
      { title: 'What we learned from 600+ microloans', text: 'Loans went to members who had taken the Church’s Starting and Growing a Business class, but most of the businesses didn’t succeed. Most borrowers had never held a job, and business money often went to family needs.' },
      { title: 'Our new model', text: 'A job first, then a business. People learn to hold a job and build skills before running a business of their own.' },
    ],
    source: `${programSource}; World Bank, Solomon Islands Economic Update, June 2026`,
  },
};

const pilots = {
  intro: 'Two 6-month pilots to build businesses SR&C owns.',
  items: [
    { label: 'Pilot 1', title: 'Café and shave ice shop', text: 'Led by the SR&C women’s team. We’re looking for a location outside the hotels, such as Pematina Plaza or the port. Rent quotes and a forecast are in progress.' },
    { label: 'Pilot 2', title: 'Farming and gardens', text: 'Raising chickens, pigs and crops to sell in local markets. Poultry demand is high: one supplier imports all the day-old chicks.' },
    { label: 'Possible pilot', title: 'HER Project', text: 'With World Vision: women make and sell reusable sanitary pads, paired with menstrual health education for girls in Makira Province.' },
  ],
  source: `${programSource}; SI trip report, November 2026; World Vision HER Project concept note`,
};

const country = {
  stats: [
    { value: '~840K', label: 'people, about 75% rural, across nearly 1,000 islands' },
    { value: '~$2,300', label: 'GDP per person, among the lowest in the Pacific' },
    { value: '156th', label: 'of 193 on the UN Human Development Index' },
    { value: '61%', label: 'live below $3.65 a day (last household survey)' },
    { value: '17%', label: 'connected to the power grid' },
    { value: '~29%', label: 'use the internet' },
  ],
  history: [
    { year: '1893', event: 'British protectorate declared' },
    { year: '1942–43', event: 'WWII Guadalcanal campaign' },
    { year: '1978', event: 'Independence from Britain' },
    { year: '1998–2003', event: '“The Tensions” ethnic conflict' },
    { year: '2003–17', event: 'Australian-led RAMSI mission' },
    { year: '2021', event: 'Riots in Honiara' },
  ],
  issues: 'One of 44 UN “Least Developed Countries.” Few formal jobs: over three-quarters of workers live off subsistence farming and fishing. Remote, scattered islands with weak power, internet and roads.',
  source: 'World Bank Country Diagnostic (2024), UNDP HDR 2022, IMF, ITU (2024), UN DESA',
};

// Stand-in photos from Wikimedia Commons (free licenses that require credit). None show SRCA
// beneficiaries; replace them with SRCA's own consented photos and update or remove these credits.
const photos = {
  hero: { alt: 'Leaf-roofed houses on stilts over the water, with green hills behind, in the Solomon Islands', credit: 'Leocadio Sebastian', license: 'CC BY 2.0', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/', source: 'https://commons.wikimedia.org/wiki/File:Solomon_Island_Field_Scoping_366.jpg' },
  education: { alt: 'A village schoolhouse and playing field on Nggatokae', credit: 'Alex DeCiccio', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', source: 'https://commons.wikimedia.org/wiki/File:Solomon_Schoolhouse.jpg' },
  'basic-needs': { alt: 'A rainwater tank for drinking water beside a house in Honiara', credit: 'Kahunapule Michael Johnson', license: 'CC BY-SA 2.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/', source: 'https://commons.wikimedia.org/wiki/File:Drinking_Water_(32531542411).jpg' },
  'job-creation': { alt: 'Bananas for sale with handwritten price tags at Honiara Central Market', credit: 'Yvonne Green / DFAT', license: 'CC BY 2.0', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/', source: 'https://commons.wikimedia.org/wiki/File:Honiara_Central_Market,_Solomon_Islands,_2012._Photo-_Yvonne_Green_-_DFAT_(12783783673).jpg' },
};

const quote = { text: 'Anyone, anywhere, has the possibility to become anything.', author: 'Elder Gerrit W. Gong' };

module.exports = { organization, glance, pillars, pilots, country, photos, quote };
