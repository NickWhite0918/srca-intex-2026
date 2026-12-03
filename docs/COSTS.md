# Running costs and build-vs-buy decisions

This is the handoff estimate of what the SRCA website costs to run each month, who should own each account, and why each part was built, configured or bought. It completes the Trello card **Must · Document running costs and build-vs-buy decisions** and feeds the IS 404 infrastructure handoff PDF. [AWS.md](AWS.md) has the original planning envelope and [DEPLOYMENT.md](DEPLOYMENT.md) the deployed resources.

**Prices checked on December 1, 2026.** Each row says where its price came from. AWS credits are shown separately and are **not** treated as zero cost: credits run out, and SRCA will not have the course account's credits.

## 1. Monthly cost of the deployed setup (AWS, Ohio `us-east-2`)

The setup in DEPLOYMENT.md:
- one `t3.micro` app server with an 8 GB gp3 disk
- an Application Load Balancer in two availability zones
- a private `db.t4g.micro` PostgreSQL database with 20 GB gp3 storage
- private S3 for photos, Secrets Manager, and CloudWatch logs kept 7 days
- no NAT gateway, no Multi-AZ

Totals use 730 hours a month and 168 a week.

| Service | Price used | Monthly | Weekly | Price source |
|---|---|---:|---:|---|
| EC2 `t3.micro` app server (Elastic Beanstalk adds no charge) | $0.0104/hour | $7.59 | $1.75 | Published on-demand rate ([Vantage](https://instances.vantage.sh/aws/ec2/t3.micro)); confirm in the [AWS Pricing Calculator](https://calculator.aws/) |
| EBS gp3 disk, 8 GB | $0.08/GB-month | $0.64 | $0.15 | AWS EBS pricing example rate; confirm in the calculator |
| Application Load Balancer, hourly | $0.0225/hour | $16.43 | $3.78 | **AWS price list, us-east-2** |
| Load balancer capacity units (LCU), low traffic of about 0.05–0.5 LCU on average | $0.008/LCU-hour | $0.29–2.92 | $0.07–0.67 | **AWS price list, us-east-2** |
| Public IPv4 addresses: 2 for the load balancer and 1 for the app server | $0.005/hour each | $10.95 | $2.52 | AWS VPC pricing (applies in all regions) |
| RDS PostgreSQL `db.t4g.micro`, Single-AZ | $0.016/hour | $11.68 | $2.69 | **AWS price list, us-east-2** |
| RDS gp3 storage, 20 GB | $0.115/GB-month | $2.30 | $0.53 | **AWS price list, us-east-2** |
| RDS backups: automated (1-day retention) plus `srca-pre-*` snapshots taken before each migration | Free up to the database size, then $0.095/GB-month | $0–1.00 | $0–0.25 | **AWS price list, us-east-2** |
| Secrets Manager: 5 application and admin secrets, plus personal database logins (about 5–10 in all) | $0.40/secret-month + $0.05 per 10,000 calls | $2.00–4.00 | $0.46–0.92 | **AWS price list, us-east-2** |
| S3 photo storage, under 5 GB including old versions | $0.023/GB-month | $0.01–0.15 | under $0.05 | **AWS price list, us-east-2** |
| CloudWatch Logs, under 1 GB a month, 7-day retention | $0.50/GB ingested | $0–0.50 | $0–0.12 | AWS CloudWatch example rate |
| Data transfer out | First 100 GB/month free across AWS | $0 | $0 | AWS on-demand pricing page |
| HTTPS certificate (ACM) and DNS (professor's `is404.net` portal) | Free | $0 | $0 | ACM public certificates are free |
| **Total before credits** | | **≈ $62–68** | **≈ $14–16** | |

The weekly total fits inside the **$35 first-week budget** (`srca-first-week-35-usd`). It also sits inside the earlier $60–100 a month planning envelope in AWS.md, at the low end. **These are estimates. Nick should compare them with actual spend in AWS Billing and Cost Explorer** before the PDF is final, and the table should be updated if actual spend differs. That check needs the account owner; this repository holds no billing data.

**What could raise the bill:**
- **Database CPU credits:** RDS `t4g` instances can charge for CPU credits ($0.075 per vCPU-hour) if they stay busy above their baseline.
- **Old snapshots:** every pre-migration snapshot is kept until someone deletes it.
- **Old photo versions:** the S3 bucket keeps old versions.
- **Scaling:** adding app servers or Multi-AZ.
- **Lab resources:** the existing course lab resources share the same account budget.

The two biggest fixed costs are the load balancer ($16.43) and public IPv4 ($10.95). Together they are about 40% of the bill, and they stay the same however little the site is used.

## 2. Services outside AWS

| Service | What it does | Monthly fixed cost | Usage cost | Price source and conditions |
|---|---|---:|---|---|
| **Stripe** (online gifts) | Card payments for the Give box | $0 | **2.9% + 30¢** per successful US card payment; **+1.5%** for international cards; **+1%** when currency conversion is needed. Example: a $50 US gift costs $1.75 in fees, and a $50 international gift costs $2.50 | [stripe.com/pricing](https://stripe.com/pricing). A reduced nonprofit rate exists only for registered nonprofits in Stripe's eligible regions where at least 80% of volume is tax-deductible donations ([Stripe support](https://support.stripe.com/questions/fee-discount-for-nonprofit-organizations)) |
| **Open-Meteo** (field weather on the staff dashboard) | Three-day forecast | $0 | Free under 10,000 calls a day; we make about 24 | [Terms](https://open-meteo.com/en/terms): free for non-profit sites without subscriptions or advertising (donations are allowed); CC BY 4.0, credited on the dashboard |
| **ExchangeRate-API** open endpoint (USD estimates) | Daily USD↔SBD rate | $0 | Free; we make about 2 calls a day | [Free terms](https://www.exchangerate-api.com/docs/free): attribution required (shown on every page that uses it); rates may be cached, not redistributed |
| **GitHub** | Code, pull requests, CI | $0 | — | Free plan |
| **Email for staff** | `solomonriseandcare@gmail.com` (from SRCA's company profile) | $0 | — | Existing Gmail |
| **Website emails** (not built yet; see section 4) | Inquiry confirmations and staff notifications | $0–1 expected | Amazon SES $0.10 per 1,000 emails | [SES pricing](https://aws.amazon.com/ses/pricing/) |

## 3. What changes when SRCA owns it

The course deployment runs in Nick's AWS account, on the professor's hostname `srca.3-06.is404.net`, with test-mode Stripe in Jackson's sandbox. To keep running after the course, SRCA needs its own accounts:

| Account | Today (course) | After handoff (SRCA owns) | Cost |
|---|---|---|---|
| AWS | Nick's account, course credits | SRCA's own AWS account; redeploy from the repository, then copy the database from a snapshot or dump | Same AWS estimate as above, about $62–68 a month; first-year AWS credits for a new account may offset part of it but run out |
| Domain | Professor's `is404.net` subdomain | SRCA registers its own domain (for example a `.org`) and hosts DNS in Route 53 | Domain about $10–20 a year at a registrar; Route 53 hosted zone $0.50 a month |
| Code | `NickWhite0918/srca-intex-2026` | Transfer to a GitHub organization SRCA controls, and give a maintainer access | $0 |
| Stripe | Jackson's sandbox (test mode, no real money) | **SRCA's own Stripe account, with live keys** | Per-gift fees only |
| Secrets | Course Secrets Manager | New secrets in SRCA's account; rotate every key and password at handoff | Included in the AWS estimate |
| Staff logins | Team accounts | SRCA staff accounts created through Manage Staff; team accounts removed | $0 |

**Important Stripe limit:** Stripe does **not** support businesses in the Solomon Islands ([stripe.com/global](https://stripe.com/global)). SRCA would need a supported-country entity to hold the Stripe account, such as a US-registered charity or the founders' US giving organization, and gifts would be paid out to that entity's bank. The alternative is a different payment provider. **SRCA must decide this before live donations**; until then the site stays in test mode, or uses the donor-inquiry fallback with no key.

**A lower-cost option after the course:** the load balancer and its two public IPv4 addresses are required by the course, but SRCA could drop them. Elastic Beanstalk can run a single instance with HTTPS on the instance. That saves about **$24–27 a month**, so AWS would come to roughly $38–41 a month. The trade-offs are a short outage during deploys and certificate renewal handled on the server. This is a change to make only with a maintainer, not before the course demo.

## 4. Build, configure or buy

The team built the parts that are specific to SRCA's work and tie into its approved field data. It used existing services for things that are risky or commodity, like payments, email delivery, weather and exchange rates.

| Area | Decision | Why | Alternatives considered (cost as of December 1, 2026) | Revisit when |
|---|---|---|---|---|
| **CRM** (contacts, inquiries, pipeline, owners, notes, CSV export) | **Build** (in this app) | Inquiries, pitches, donations and field data share one database, staff login and MFA, and audit log. There is no per-seat fee, no second system to keep in sync, and nothing to integrate. SRCA's volume is small: a few staff and hundreds of contacts. | **Configure HubSpot free CRM:** $0, but limited to 2 users and 1,000 contacts, with HubSpot branding, and it would need an integration to receive inquiries ([HubSpot](https://www.hubspot.com/pricing/crm)). Starter is $20 a seat a month, or $7 billed annually. **Buy a nonprofit CRM:** Salesforce's nonprofit program offers donated licenses, but eligibility for a Solomon Islands charitable trust wasn't confirmed and setup is complex. | SRCA has more than about 3 fundraising staff, needs email campaigns, or has no developer to maintain the app |
| **Site management** (page text, business profiles, stories, version history) | **Build** (`/admin/content`) | It uses the same login and roles, needs a second person's review before publishing, and keeps the story-consent and photo-consent checks. Public pages also show live approved results, which a separate CMS couldn't show without custom work. Cost $0. | **WordPress.com Personal:** $4 a month billed yearly, or $9 monthly ([WordPress.com](https://wordpress.com/pricing/)). **Squarespace Basic:** shown as $19–25 a month ([Squarespace](https://www.squarespace.com/pricing)). Either would split the site in two, with no approved-data counters, no consent gates, and a second login. | SRCA wants staff to redesign pages themselves, not just edit text |
| **Website email** (inquiry confirmations, staff notifications) | **Buy a sending service** (not built yet) | Running our own mail server isn't realistic, and deliverability needs SPF, DKIM and DMARC on a domain SRCA controls (Trello: *Configure SPF, DKIM, and DMARC*). | **Amazon SES:** $0.10 per 1,000 emails, already in AWS; needs domain checks and production access. **Resend:** free for 3,000 emails a month (100 a day); Pro is $20 a month, with 50% off for registered nonprofits ([Resend](https://resend.com/pricing)). **Google Workspace for Nonprofits:** free staff mailboxes if eligible; eligibility outside the US wasn't confirmed ([Google](https://www.google.com/nonprofits/eligibility/)). | Once SRCA has its own domain: use SES, under $1 a month at expected volume |
| **Payments** | **Buy** (Stripe Checkout) | Card data never touches SRCA's servers, there's no monthly fee, and monthly gifts are built in. | PayPal or a giving platform; a local Solomon Islands bank gateway. See the Stripe country limit above. | SRCA chooses which entity holds the payment account |
| **Field data capture** | **Build** (offline PWA) | It needs consent records, a review-before-publish step and sync without duplicates, all tied to the public results. | KoboToolbox and ODK are mature and free for offline forms, but they lack SRCA's consent and publishing workflow (see [DECISIONS.md](DECISIONS.md)). | SRCA wants many new survey forms without a developer |
| **Hosting** | **Configure** AWS (Elastic Beanstalk, RDS, S3) | The course requires AWS, RDS, Elastic Beanstalk, a load balancer and HTTPS. | Lightsail, or a platform-as-a-service with managed Postgres, can be cheaper for a small site but doesn't meet the course rules. | After the course, if cost matters more than AWS features |
| **Weather and exchange rates** | **Configure** free public APIs | Free, no key, and documented in [EXTERNAL-APIS.md](EXTERNAL-APIS.md). | Paid weather and FX APIs ($10 a month and up) aren't needed at this volume. | Usage passes the free limits, or SRCA starts paid subscriptions or ads (Open-Meteo's non-commercial terms) |

## 5. Bottom line for the handoff estimate

| Scenario | Monthly | Yearly |
|---|---:|---:|
| Course setup as deployed (before credits) | $62–68 | $744–816 |
| SRCA-owned, same setup, plus its own domain and DNS | $63–70 | $760–840 |
| SRCA-owned, single instance (no load balancer), plus domain | $39–43 | $470–520 |
| **Plus Stripe fees on gifts** | About 3.5% of a $50 US gift, 5% of a $50 international gift | — |

No paid upgrades or subscriptions are needed. **Still to confirm:**
- Nick checks the actual spend in AWS Billing against section 1.
- SRCA decides who owns the AWS, domain and Stripe accounts after the course, and which entity holds payments.
- The team re-checks the EC2 and EBS rates in the AWS Pricing Calculator before submitting the IS 404 PDF.

## Read-only billing check — December 3, 2026

AWS Cost Explorer for Nov 30 through Dec 3 returned approximately $10.17 in account-wide UnblendedCost after excluding Credit/Refund record types: Nov 30 $1.9135, Dec 1 $3.3685, Dec 2 $3.3798, Dec 3 $1.5054. Recent days are estimated/incomplete; Project cost-tag values were unavailable, so this conservatively includes the account’s other work. Net cost after credits was approximately zero. A simple unchanged-usage full-week projection is roughly $22–24, not a guaranteed bill. The project’s first-week $35 cap remains. A bounded $1, private db.t4g.micro/20GB/Single-AZ restore rehearsal of at most six hours was explicitly approved by Nick after this check; no restore instance has been created by this release. Tanner will perform and clean up the rehearsal. Production is currently that instance class with PostgreSQL 18.3, private networking and one-day backups.
