// Labeled examples the inquiry triage model learns from (src/triage.js). Written by the team to cover the ways
// donors, funders, universities, businesses and volunteers describe what they want, plus common spam.
// These are invented examples, not real inquiries. They are kept separate from the 30+ evaluation cases in
// scripts/triage-eval-cases.json so the accuracy report is measured on inquiries the model has never seen.
// Each example: [text, type, pillar] where pillar is education | basic-needs | job-creation | none.
const examples = [
  // Donors (individuals and families giving money)
  ['I would like to make a gift in memory of my mother who loved teaching children to read', 'donor', 'education'],
  ['Our family wants to give monthly to help families who need food and clean water', 'donor', 'basic-needs'],
  ['Can I donate to cover school fees for a student for a full year', 'donor', 'education'],
  ['I want to sponsor a family home repair after the cyclone damage', 'donor', 'basic-needs'],
  ['Please tell me how my donation would help people start small businesses', 'donor', 'job-creation'],
  ['I give to a few charities each December and would like to include SRCA this year', 'donor', 'none'],
  ['My church group collected money and we want to send it where it is needed most', 'donor', 'none'],
  ['Is my gift tax deductible in the United States and can I give by bank transfer', 'donor', 'none'],
  ['I would love to fund school supplies and uniforms for a classroom', 'donor', 'education'],
  ['We want to donate towards water tanks and sanitation for a village', 'donor', 'basic-needs'],
  ['Could I set up a recurring donation for a sewing business starter kit', 'donor', 'job-creation'],
  ['I served a mission in the Solomon Islands and want to give back with a donation', 'donor', 'none'],
  // Funders (foundations, grant makers, corporate giving programs)
  ['Our foundation funds literacy programs in the Pacific and our grant cycle opens in March', 'funder', 'education'],
  ['We are a family foundation reviewing proposals for clean water and housing projects', 'funder', 'basic-needs'],
  ['The corporate giving committee would like a proposal for a microenterprise grant', 'funder', 'job-creation'],
  ['Please send your budget and annual report so our trustees can consider a grant', 'funder', 'none'],
  ['Our fund supports livelihood and employment programs and we would like to discuss eligibility', 'funder', 'job-creation'],
  ['We provide multi-year grants to organizations improving school attendance', 'funder', 'education'],
  ['Our company matches employee giving and would like to partner on a matching campaign', 'funder', 'none'],
  ['The rotary club grant committee is interested in funding a health and nutrition project', 'funder', 'basic-needs'],
  ['We are a philanthropic trust and want to understand your governance before funding', 'funder', 'none'],
  ['Our grant program for women entrepreneurs is accepting letters of intent', 'funder', 'job-creation'],
  // Universities (students, professors, programs)
  ['I am a professor and my capstone class needs a real client for a semester project', 'university', 'none'],
  ['Our student team wants to build a tutoring program as our service learning project', 'university', 'education'],
  ['We are engineering students interested in designing a rainwater collection system', 'university', 'basic-needs'],
  ['My business school class could write business plans for your new enterprises', 'university', 'job-creation'],
  ['Our research lab studies teacher training and would like to collaborate', 'university', 'education'],
  ['I am a graduate student looking for an internship with a nonprofit in the Pacific', 'university', 'none'],
  ['The public health program wants to place students on a nutrition study', 'university', 'basic-needs'],
  ['Our entrepreneurship club wants to mentor your small business owners remotely', 'university', 'job-creation'],
  ['Could your organization be a partner for our international development course', 'university', 'none'],
  ['Students in our nursing program want to run hygiene workshops', 'university', 'basic-needs'],
  // Businesses (companies offering products, services, jobs, supply chains)
  ['Our company could hire graduates from your job training program', 'business', 'job-creation'],
  ['We run a fishing business in Honiara and want to buy from local suppliers you support', 'business', 'job-creation'],
  ['Our hardware store can donate building materials at cost for home repairs', 'business', 'basic-needs'],
  ['We are a software company and could offer laptops and training for schools', 'business', 'education'],
  ['I own a tourism business and would like to partner with your handicraft makers', 'business', 'job-creation'],
  ['Our logistics firm can ship donated goods to the islands free of charge', 'business', 'basic-needs'],
  ['We want to sponsor an event with our brand and offer jobs to trainees', 'business', 'job-creation'],
  ['Our bank wants to offer savings accounts and financial literacy to your entrepreneurs', 'business', 'job-creation'],
  ['We sell solar lights and could supply them to families at a discount', 'business', 'basic-needs'],
  ['A publishing company here, we could provide textbooks for your schools', 'business', 'education'],
  // Volunteers (giving time and skills)
  ['I am a retired teacher and would love to volunteer to help train local teachers', 'volunteer', 'education'],
  ['I am a nurse and could volunteer for two weeks during a health outreach', 'volunteer', 'basic-needs'],
  ['I would like to volunteer my accounting skills to help small business owners keep books', 'volunteer', 'job-creation'],
  ['Can I volunteer remotely doing graphic design or social media for you', 'volunteer', 'none'],
  ['Our youth group wants to spend a week volunteering on a building project', 'volunteer', 'basic-needs'],
  ['I speak Pijin and want to help as a translator for your field team', 'volunteer', 'none'],
  ['I am a carpenter and could help build classrooms if you need hands', 'volunteer', 'education'],
  ['I have free time on weekends and want to help however I can', 'volunteer', 'none'],
  ['I would like to mentor a young entrepreneur over video calls', 'volunteer', 'job-creation'],
  ['My family is moving to Honiara next year and we want to serve with you', 'volunteer', 'none'],
  // Other (press, general questions, partnerships that are not giving)
  ['I am a journalist writing a story about community development in Malaita', 'other', 'none'],
  ['What is the best way to get information about your annual report', 'other', 'none'],
  ['I received a message from someone claiming to work for you, is this real', 'other', 'none'],
  ['I want to unsubscribe from your newsletter please remove my address', 'other', 'none'],
  ['Do you have any job openings for a program manager position', 'other', 'none'],
  ['Our nonprofit works nearby and we would like to coordinate so we do not duplicate efforts', 'other', 'none'],
  ['I am a parent and want to know if my child can enroll in your school program', 'other', 'education'],
  ['My village needs help with a broken water pump, who should we contact', 'other', 'basic-needs'],
  ['I have an idea for a business and want to know if you give loans', 'other', 'job-creation'],
];

// Spam that gets past the hidden honeypot field: search engine marketing, crypto, link drops and scams.
const spam = [
  'Boost your website ranking with our SEO services, guaranteed first page on Google, reply for pricing',
  'Crypto investment opportunity double your bitcoin in 7 days click here http://example.biz',
  'Buy cheap followers and likes for your instagram and facebook pages today',
  'We noticed your website is slow, our web design agency can rebuild it for a low price',
  'Congratulations you have won a prize claim your reward at http://example.win now',
  'Get a business loan approved in 24 hours no credit check apply now',
  'Hello dear, I am a widow with a large inheritance and need a trusted partner to transfer funds',
  'Check out my casino site http://a.example http://b.example best bonus offers',
  'We offer guest posting and backlinks on high authority sites, contact our sales team',
  'Cheap pharmacy pills shipped worldwide without prescription visit our store',
  'Increase your sales with our lead generation and email marketing lists for sale',
  'Earn money from home working only two hours a day, limited spots, sign up now',
  'Your domain is about to expire, renew immediately at our registrar to avoid losing it',
  'Hi, I am a freelance developer who can build an app for your business at an affordable rate',
  'Get verified on social media fast, guaranteed blue badge, message us on telegram',
];
const ham = examples.map(([text]) => text);
module.exports = { examples, spam, ham };
