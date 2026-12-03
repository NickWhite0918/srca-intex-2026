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
    { title: "How it's run", text: 'A local team based in Honiara. Funded mainly by the Lindley family, with plans to grow our donor base over time and generate revenue.' },
  ],
};

const glance = {
  source: programSource,
  stats: [
    { value: '977', label: 'children kept in school through school fees' },
    { value: '105', label: 'W.A.S.H. stations built, serving 450+ people' },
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
    stat: { value: '105', label: 'W.A.S.H. stations built, serving 450+ people' },
    intro: 'Each W.A.S.H. (water, sanitation and hygiene) station built at a member’s home includes a water tank, toilet, shower and sink, giving families safe water and sanitation.',
    items: [
      { title: 'Clean water', text: '105 W.A.S.H. stations built at members’ homes, serving 450+ people with safe water and sanitation.' },
      { title: 'Home repairs', text: 'Fixing and rebuilding homes for widows, the elderly and single parents.' },
      { title: 'Disaster-ready homes', text: 'Reinforcing homes against cyclones and other disasters.' },
      { title: 'Food support', text: '65 widows and single mothers receive food: those with no way to earn a living and no family to help.' },
    ],
    note: 'Local SRCA crews do the building, so this work also creates jobs.',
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

// Each pilot's map entry puts it on the Impact map as a "Planned pilot" (no results), at the place SRCA named.
const pilots = {
  intro: 'Two 6-month pilots to build businesses SRCA owns.',
  items: [
    { label: 'Pilot 1', map: { place: 'Honiara (Pematina Plaza or the port area)', lat: -9.428, lng: 159.951, pillar: 'job-creation' }, title: 'Café and shave ice shop', text: 'Led by the SRCA women’s team. We’re looking for a location outside the hotels, such as Pematina Plaza or the port. Rent quotes and a forecast are in progress.' },
    { label: 'Pilot 2', map: { place: 'Guadalcanal (site not chosen yet)', lat: -9.53, lng: 160.12, pillar: 'job-creation' }, title: 'Farming and gardens', text: 'Raising chickens, pigs and crops to sell in local markets. Poultry demand is high: one supplier imports all the day-old chicks.' },
    { label: 'Possible pilot', map: { place: 'Makira Province', lat: -10.38, lng: 161.72, pillar: 'job-creation' }, title: 'HER Project', text: 'With World Vision: women make and sell reusable sanitary pads, paired with menstrual health education for girls in Makira Province.' },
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

// SRCA's own photos, shared by SRCA for use on this site (built by scripts/build-photos.js).
// Alt text describes each photo without naming the people in it, except the founders.
const photos = {
  hero: { alt: 'Homes on stilts along the waterfront of a coastal village in the Solomon Islands' },
  education: { alt: 'Children in green school uniforms at their desks in an open-air classroom' },
  'basic-needs': { alt: 'A family home with a new blue water tank and washing station, built by SRCA' },
  'job-creation': { alt: 'SRCA’s local building crew beside a new water tank they installed' },
  // focus = CSS object-position for the full-screen photo; card = corner for the title card, chosen to keep faces clear.
  'work-education': { alt: 'Schoolchildren in green uniforms gathered with their teachers and visitors', focus: '50% 30%', card: 'bottom-left' },
  'work-basic-needs': { alt: 'Two women beside a new water tank and concrete sink at their home', focus: '40% 62%', card: 'top-right' },
  'work-job-creation': { alt: 'Women working together around a table during a small business class', focus: '50% 62%', card: 'top-right' },
  repairBefore: { alt: 'Before: a small, damaged home made of rusted metal sheets' },
  repairAfter: { alt: 'After: the rebuilt home, raised off the ground with a blue wall and a new porch' },
  impactBanner: { alt: 'Families from a village gathered on a path in front of a leaf-roofed house' },
  businessBanner: { alt: 'SRCA’s local crew mixing concrete and laying blocks together on a building site' },
  involvedBanner: { alt: 'Local crew members and a volunteer standing in front of a water tank they installed' },
  accountabilityBanner: { alt: 'A smiling woman holding an SRCA tote bag beside a hedge of red flowers' },
  founders: { alt: 'Founders Corey and Janis Lindley with a village community on a beach' },
  team: { alt: 'The SRCA team together in the Honiara office' },
  fieldOfficers: { alt: 'Two SRCA field officers in uniform' },
};

// Public contacts, one per Get involved path. Until SRCA supplies approved names, each card shows
// its team (e.g. "Our university partnerships team"). To name a person, set name (and optionally email):
// the card then shows the person with the role beneath. Never fill these with invented people.
const contacts = {
  donor: { name: null, team: 'Our donor relations team', role: 'Donor relations', email: null, helpsWith: 'Gifts, monthly giving and funding proposals' },
  university: { name: null, team: 'Our university partnerships team', role: 'University partnerships', email: null, helpsWith: 'Student projects, faculty expertise and research' },
  business: { name: null, team: 'Our business partnerships team', role: 'Business partnerships', email: null, helpsWith: 'Mentoring, expertise and in-kind support for SRCA businesses' },
};

// Get involved paths. Each one ends at the inquiry form with its type (and a likely kind of support) prefilled.
// Sponsor a need: fixed-amount gifts for one specific thing (Get involved, focus-area pages, Home give box).
// Amounts are whole US dollars. They are estimates until SRCA confirms them; staff edit them in Site content.
const sponsorships = {
  heading: 'Sponsor something specific.',
  intro: 'Pay for one thing a family needs, from a year of school to a W.A.S.H. station at their home.',
  note: 'Amounts are estimates to be confirmed by SRCA.',
  options: [
    { id: 'school-year', pillar: 'education', title: 'A year of school', amount: '150',
      text: 'Pays one child’s school fees for a full school year.',
      basis: 'Based on the Solomon Islands Ministry of Education fee limit for an urban primary school (up to SBD 1,200 a year).' },
    { id: 'home-repair', pillar: 'basic-needs', title: 'Repairs for a family home', amount: '1500',
      text: 'Fixes a roof, walls or floor for a widow, an elderly person or a single parent, built by a local SRCA crew.',
      basis: 'Placeholder until SRCA confirms the typical cost.' },
    { id: 'wash-station', pillar: 'basic-needs', title: 'A W.A.S.H. station', amount: '2500',
      text: 'Gives a family a water tank, toilet, shower and sink at home, built by a local SRCA crew.',
      basis: 'Placeholder until SRCA confirms the typical cost.' },
  ],
};

const involvement = [
  {
    id: 'donors', type: 'donor', contact: 'donor', label: 'Donors & funders', heading: 'Help good work grow.',
    intro: 'Give once or every month, or fund a focus area. Foundations and institutions can send a funding proposal.',
    ways: [
      { title: 'Give once or monthly', text: 'Gifts pay school fees, build W.A.S.H. stations and keep local crews working.' },
      { title: 'Fund a focus area', text: 'Choose education, clean water and shelter, or job creation.' },
      { title: 'Institutional funding', text: 'Send a proposal and we’ll share program details, governance and reporting.' },
    ],
    cta: { label: 'Start a donor inquiry', href: '/contact?type=donor&support=funding' },
    secondary: { label: 'Send a funding proposal', href: '/contact?type=funder&support=funding' },
  },
  {
    id: 'universities', type: 'university', contact: 'university', label: 'Universities', heading: 'Put learning to work.',
    intro: 'Student teams and faculty can take on real problems facing families and SRCA businesses in the Solomon Islands.',
    ways: [
      { title: 'Student team projects', text: 'Pick an open problem from our project board and apply as a team.' },
      { title: 'Faculty expertise', text: 'Advise on education, water and sanitation, or small-business programs.' },
      { title: 'Research partnerships', text: 'Help us measure what works, using approved, privacy-safe program data.' },
    ],
    cta: { label: 'Start a university inquiry', href: '/contact?type=university&support=student-projects' },
    secondary: { label: 'See the project board', href: '/university-projects' },
  },
  {
    id: 'businesses', type: 'business', contact: 'business', label: 'Businesses', heading: 'Build opportunity.',
    intro: 'SRCA is starting businesses that create local jobs. Your experience can help them become self-sustaining.',
    ways: [
      { title: 'Mentoring', text: 'Coach the teams running our café and farming pilots.' },
      { title: 'Practical expertise', text: 'Share know-how in operations, food service, agriculture or finance.' },
      { title: 'In-kind support', text: 'Donate equipment, supplies or services our businesses need.' },
    ],
    cta: { label: 'Start a business inquiry', href: '/contact?type=business&support=mentoring' },
    secondary: { label: 'See our businesses', href: '/businesses' },
  },
];

// Friendly names for the inquiry types stored in the CRM (src/validation.js).
const inquiryTypeLabels = { donor: 'Donor', funder: 'Institutional funder', university: 'University', business: 'Business', volunteer: 'Volunteer', other: 'Something else' };

// Summarised from SRCA's "Our Founders" bio (shared by SRCA, December 2026).
const founders = {
  names: 'Corey and Janis Lindley',
  summary: 'Corey and Janis Lindley founded SRCA, together with local Solomon Islanders, after serving an 18-month mission for The Church of Jesus Christ of Latter-day Saints in the Solomon Islands. They saw a complex set of needs up close, and they continue to fund the work today.',
  detail: 'They have spent decades helping families around the world build lives of dignity and self-reliance. They love the people of the Solomon Islands and feel a deep stewardship to use what they have been given to help communities rise.',
};

// Businesses page: SRCA's "a job first, then a business" model (from the briefing deck and trip report).
const businessModel = [
  { title: 'Start with a job', text: 'SRCA employs 110 local people, many building W.A.S.H. stations and repairing homes. A steady job teaches skills and habits a business needs.' },
  { title: 'Build business skills', text: 'Classes such as Starting and Growing a Business, plus mentoring from people who have run businesses.' },
  { title: 'Grow a business', text: 'SRCA is starting businesses it owns, and good ideas from the community can grow into businesses of their own.' },
];

// Kinds of ideas the pitch page suggests. Examples only; any idea is welcome.
const pitchIdeas = ['Food and market stalls', 'Farming, chickens and pigs', 'Fishing', 'Solar charging and power', 'Sewing and crafts', 'Building and repairs', 'Transport', 'Cleaning and services'];

// Accountability page. Facts come from SRCA's Company Profile (registered as CT 134 of 2026 under
// the Charitable Trust Act).
const accountability = {
  registration: { number: 'CT 134 of 2026', act: 'Charitable Trust Act', country: 'Solomon Islands' },
  // How a field result reaches the public site (the approval workflow in the field app and staff review).
  path: [
    { title: 'Recorded in the field', text: 'Field officers log visits, people served and business numbers in our field app, even without signal.' },
    { title: 'Reviewed by staff', text: 'Staff check each entry and its photos. A photo of a person can’t be approved without that person’s consent.' },
    { title: 'Approved or rejected', text: 'Only approved entries go any further. Private notes and exact GPS points never leave staff tools.' },
    { title: 'Published here', text: 'Approved entries add to the counters and the Impact map, with an “as of” date.' },
  ],
  oversight: [
    { title: 'Where the money comes from', text: 'Mainly the charitable giving of the Lindley family in the United States, plus other donors and possible Church grants.' },
    { title: 'How it’s accounted for', text: 'Cash-based accounting, with monthly reports sent to donors and to the authorities.' },
    { title: 'How spending is approved', text: 'Every expenditure is reviewed and approved before money is spent.' },
    { title: 'Who decides', text: 'A committee guides decisions, in consultation with donors and partners.' },
    { title: 'School fees', text: 'SRCA is an authorized provider of the Church’s P-13 education funds, so tuition support is channelled fairly and responsibly.' },
    { title: 'Where it goes', text: 'SRCA is a non-profit. All resources go to humanitarian and educational support.' },
  ],
  // The village map's four steps, from noticing a need to the team arriving (company profile, "Organizational Structure").
  village: [
    'Ministering visits and Relief Society sisters get to know each home.',
    'They notice a family in need and tell local Church leaders.',
    'Leaders bring the need to SRCA’s committee, which decides how to help.',
    'Our local team from Honiara comes to help the family.',
  ],
  priorities: ['Widows', 'Elderly people', 'Single parents', 'Families living with disability', 'Families with no income'],
  values: ['Faith in action', 'Compassion', 'Integrity', 'Self-reliance', 'Family-centred support'],
  source: 'SRCA Company Profile, 2026',
  // The founders' U.S. private foundation. Its IRS returns are public. They show the Lindleys' giving through
  // Orchard Charities; they are not SRCA's own accounts (its 2022-2024 grant lists don't name SRCA).
  foundation: {
    title: 'Founders’ foundation: Orchard Charities (IRS Form 990-PF)',
    text: 'Corey and Janis Lindley, who fund SRCA, also direct Orchard Charities, a U.S. private foundation (EIN 87-1167341). Its tax returns are public and show their charitable giving through that foundation. They are not SRCA’s own accounts, which will be listed here once SRCA publishes them.',
    profile: 'https://projects.propublica.org/nonprofits/organizations/871167341',
    filings: [
      { year: '2024', url: 'https://projects.propublica.org/nonprofits/organizations/871167341/202523219349108607/full' },
      { year: '2023', url: 'https://projects.propublica.org/nonprofits/organizations/871167341/202412139349100231/full' },
      { year: '2022', url: 'https://projects.propublica.org/nonprofits/organizations/871167341/202303139349101890/full' },
    ],
  },
};

const quote = { text: 'Anyone, anywhere, has the possibility to become anything.', author: 'Elder Gerrit W. Gong' };

module.exports = { sponsorships, accountability, organization, glance, pillars, pilots, country, photos, founders, businessModel, pitchIdeas, quote, contacts, involvement, inquiryTypeLabels };
