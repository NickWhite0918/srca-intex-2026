# SRCA Website Handoff Guide

December 3, 2026 · INTEX team 3-06

> This is a copy of the handoff guide kept with the code so it moves with the repository. The living version, which the team may still update, is the Claude Doc at https://claude.ai/artifact/4kRoDAzLNxnZiRfbycBq9t. If the two differ, use the newer one.

## About this guide

This guide hands Solomon Rise & Care Association (SRCA) a working website and tells SRCA how to take ownership of it, run it day to day, and keep it healthy. It was written by the BYU INTEX team 3-06 (Jackson McClean, Nick White, Tanner Mayfield, Tye Buckley) in December 2026.

The website is one application with three parts:

| Part | Who uses it | Where |
| --- | --- | --- |
| Public website | Donors, partners, universities, businesses and the public | The home page and everything in its menu |
| Staff workspace | SRCA staff with an invited account | `/admin` (sign in at `/login`) |
| Field app | Field officers recording visits and results, even without signal | `/field/`, installed on a phone |

Today the site runs at https://srca.3-06.is404.net in the team's course AWS account, with online giving in Stripe **test mode** (no real money). Example projects on the site are labeled as examples until SRCA adds its own.

**Who should read what**

- **SRCA leadership:** Handoff plan, Accounts and ownership, Running costs, Known limitations.
- **Whoever sets up SRCA's accounts (an IT volunteer or contractor):** Moving the site into SRCA's own accounts, Keeping it running.
- **Staff:** Staff accounts and security, Everyday staff tasks, Field app, Online giving.

## Handoff plan

The handoff is complete when SRCA runs the site from its own accounts, every item in the sign-off checklist below is ticked, and the team's access is removed. The current site lives in the course's AWS account and on the course's web address, and neither is guaranteed after the course ends, so SRCA and the team should agree a finish date first.

**Open question:** how long will the course AWS account and `srca.3-06.is404.net` stay up? Nick confirms this, and the finish date is set before it.

**Stages, in order**

1. **Agree people and dates.** SRCA names a site owner, a backup owner and a technical maintainer (staff, volunteer or contractor). Set the finish date.
2. **SRCA creates its accounts.** AWS, GitHub organization, domain, and Stripe (under the organization chosen to hold payments). Each with two owners and MFA.
3. **The team transfers what it can.** The GitHub repository moves to SRCA's organization. Nothing secret is sent; see the next part.
4. **The maintainer builds the new site** following Moving the site into SRCA's own accounts, while the old site keeps running.
5. **Test, then switch.** Run the sign-off checklist on the new site, then point SRCA's domain at it.
6. **Close the old site.** The team disables its staff accounts, removes its own AWS, GitHub and Stripe access, and deletes the course environment once SRCA confirms.

**Passing over accounts and secrets safely**

- **Nothing secret is copied over.** SRCA's new site gets brand-new passwords and keys, created inside SRCA's own AWS Secrets Manager. The team never needs to send a password, key or authenticator code, and SRCA should refuse any that arrive by email or chat.
- **Data moves account to account,** not through anyone's laptop: share the database snapshot from the course AWS account to SRCA's (AWS can share snapshots between accounts), and copy the photo bucket the same way.
- **Access is granted, then removed.** Where SRCA needs a team member's help, add them temporarily under their own name with MFA, and remove them when the job is done.
- **Stripe goes live in SRCA's own account;** the team's test-mode sandbox is simply abandoned.

**Sign-off checklist (SRCA ticks each one on the new site)**

- [ ] Two SRCA admins can sign in with their authenticator apps
- [ ] A test inquiry from the Contact page appears in Donor & Partners
- [ ] A field entry recorded on a phone (including once offline) syncs, is approved, and shows in the public results
- [ ] A page edit is drafted, reviewed by a second person and published
- [ ] A real gift of a few dollars goes through Stripe, appears in Donation history, and is refunded
- [ ] Admins can export the CRM to a spreadsheet
- [ ] A database snapshot is taken and a test restore works
- [ ] AWS budget alerts are set
- [ ] The team's staff, AWS, GitHub and Stripe access is removed
- [ ] The course environment is deleted

## Accounts and ownership

SRCA must own every account below before the course ends; today they belong to team members or the course. Every password, key and secret is replaced (rotated) during the move, so nothing set by the team keeps working afterwards.

| Account | Used for | Today | After handoff (SRCA owns) | Cost |
| --- | --- | --- | --- | --- |
| AWS | Hosting, database, photo storage, secrets, backups | Nick's course account | SRCA's own AWS account, with two admins and MFA | About $39–70 a month (see Running costs) |
| Domain | The web address | Course subdomain `srca.3-06.is404.net` | SRCA's own domain (for example a `.org`), DNS in AWS Route 53 | About $10–20 a year, plus $0.50 a month for DNS |
| Code (GitHub) | The source code and its history | `NickWhite0918/srca-intex-2026` | A GitHub organization SRCA controls; the team transfers the repository | $0 |
| Stripe | Online gifts | Jackson's sandbox, test mode only | SRCA's own Stripe account with live keys (see the country limit under Online giving) | Fees per gift only |
| Slack (optional) | Alerts to staff about new leads and gifts | Not yet connected to an SRCA workspace | An SRCA-owned Slack workspace and alert channel | $0 on Slack's free plan |
| AI providers (optional) | Staff-drafted wording and reply suggestions | Each staff member's own key, if they choose | Same: staff use their own OpenAI, Claude or Gemini key | Paid per use by whoever owns the key |
| Staff accounts | Signing in to the staff workspace | Team members' accounts | SRCA staff accounts; team accounts disabled | $0 |

**Before anything else:** decide which SRCA person (and a backup) will hold the AWS, domain, GitHub and Stripe logins. Give each account at least two owners so SRCA is never locked out.

## Moving the site into SRCA's own accounts

Budget one to two working days for someone comfortable with AWS; these steps haven't yet been run end to end in a fresh account, so allow time for surprises. The current site keeps running until the new one is checked. The repository's `infra/foundation.yaml` template and `docs/AWS.md` hold the exact settings; the steps below are the order to follow.

1. **Create SRCA's accounts.** An AWS account (turn on MFA for the root user, then create named admin users and stop using root), a GitHub organization, and a domain at a registrar.
2. **Take over the code.** The team transfers the repository to SRCA's GitHub organization. Give one maintainer admin access.
3. **Build the AWS foundation.** In region Ohio (`us-east-2`), create the stack from `infra/foundation.yaml`. It creates the network, a private PostgreSQL database with daily backups and deletion protection, private photo storage (S3), and the app's secrets (database owner and app passwords, session key, authenticator encryption key).
4. **Create the two app roles.** Elastic Beanstalk needs a **service role** (AWS's recommended Elastic Beanstalk service and enhanced-health policies) and an **app-server role** (instance profile) with AWS's web-tier policy, `AmazonSSMManagedInstanceCore` for private admin access, and a small policy that allows only: reading the app's three runtime secrets (app database password, session key, authenticator key), and reading, writing and listing the photo bucket. Without these the site won't start or can't show photos. `docs/AWS.md` step 3 lists them exactly.
5. **Set up the web address.** Create a Route 53 hosted zone for SRCA's domain and point the registrar at it. Request a free HTTPS certificate in AWS Certificate Manager and approve it with the DNS record it gives you.
6. **Create the app environment.** In Elastic Beanstalk, create the `srca-intex` application with Node 24 on Amazon Linux 2023, using the network, certificate and roles from steps 3–5. Package the code with `npm run package:aws` and upload it. Health may show red until the database is set up in step 8.
7. **Give the app its settings.** Set the plain settings (`NODE_ENV=production`, `PUBLIC_ORIGIN=https://<SRCA's domain>`, `DB_HOST`, `DB_NAME=srca`, `DB_USER=srca_app`, `DB_SSL=true`, `STORAGE_DRIVER=s3`, `S3_BUCKET`, `AWS_REGION=us-east-2`, `TRUST_PROXY_HOPS=2`). Connect `DB_PASSWORD`, `SESSION_SECRET` and `MFA_ENCRYPTION_KEY` as **environment secrets** pointing at their Secrets Manager entries, never typed into plain settings.
8. **Set up the database.** Open a private Session Manager connection to the database through the app server (no SSH). As the database owner, run `npm run db:migrate` to create the tables, then run `infra/runtime-grants.sql` with `psql`: it creates the `srca_app` login the site uses, gives it only the access it needs, and asks you to set its password to the value in the app-password secret.
9. **Move the data.** Share a snapshot of the course database from the course AWS account to SRCA's (AWS supports sharing snapshots between accounts), restore it, then repeat step 8's `db:migrate` and grants. Copy the photo bucket's contents to SRCA's bucket. If SRCA prefers a clean start, skip this step and run `npm run db:seed` for the sample projects instead.
10. **Point the domain at the site.** Add the DNS record from your domain to the Elastic Beanstalk environment, with the load balancer redirecting plain HTTP to HTTPS. Check that `/healthz` and `/readyz` load and the environment shows **Green**.
11. **Create the first admin.** Over the same private connection, run `npm run staff:create` to make SRCA's first administrator, who then signs in and sets up an authenticator app. That admin invites everyone else from the Team page.
12. **Decide on the site-editing connection.** The "Code, design & features" tool in the staff workspace proposes site changes through a GitHub App and an AWS deploy role, both currently owned by Nick. Either leave it off (don't set `SITE_DEPLOY_ENABLED`; everything else works), or set up SRCA's own GitHub App and deploy role following `docs/SITE-CHANGES.md`, with a new key.
13. **Switch over and lock down.** Connect SRCA's own Stripe account (see Online giving) and, if wanted, Slack alerts (see Keeping it running). Then finish the sign-off checklist in the Handoff plan.

**Check before announcing the new address:** send a test inquiry and see it in Donor & Partners; record a field entry and approve it; publish a small page edit; make a test gift. These four checks cover every part of the site.

## Running costs

Running the site costs SRCA about **$39–70 a month**, depending on one choice: keeping the load balancer or not. There are no subscriptions; Stripe takes a fee only when a gift is made. Prices were checked on December 1, 2026 in AWS region Ohio and will drift; recheck them in the [AWS Pricing Calculator](https://calculator.aws/) before committing.

| Setup | Monthly | Yearly |
| --- | --- | --- |
| Same as today (app server, load balancer, database), plus SRCA's domain and DNS | $63–70 | $760–840 |
| One app server with HTTPS on the server, no load balancer, plus domain | $39–43 | $470–520 |
| Stripe fees on gifts | 2.9% + 30¢ per US card gift (a $50 gift costs $1.75); about 5% for international cards | — |

**Where the money goes:** the load balancer ($16) and public IP addresses ($11) are about 40% of the bill and stay the same however quiet the site is. The database is about $14 and the app server about $8. Storage, secrets, backups and logs add a few dollars.

**Free services the site uses:** daily exchange rates (ExchangeRate-API, attribution shown on the site), GitHub, and maps drawn by the site itself. A free weather service (Open-Meteo) is wired in but not shown at the moment.

**Keep the bill predictable:**

- Set an AWS Budget with an email alert at $50 and $80 a month. Alerts warn; they don't stop charges.
- Delete old database snapshots once a newer one exists; each one is kept (and billed) until deleted.
- A new AWS account may get first-year credits, but plan as if it won't.

## Staff accounts and security

Only invited staff can sign in, and every account needs a password plus a six-digit code from an authenticator app (such as Google Authenticator or Microsoft Authenticator). Admins manage people from the **Team** page in the staff workspace.

**Invite someone**

1. On the Team page, enter their name and email and choose a role. The site does not send email, so copy the private invitation link and send it to them yourself.
2. They open the link (it works once and expires after 48 hours), choose a password of at least 12 characters, and set up their authenticator app.
3. They're in. Admins never see anyone's password or authenticator key.

**Roles** (admins can adjust what each role allows, and give one person an exception)

| Role | Can do |
| --- | --- |
| Admin | Everything, including managing staff, roles, settings, exports and permanent deletion |
| CRM manager | All leads: create, edit, contact, assign, share, archive; donor directory and gifts |
| Relationship staff | Their own and shared leads: notes, stages, drafts |
| Content editor | Edit site text, stories and photos; publishing needs a separate permission |
| Field worker | Record field entries and see their own |
| Field reviewer | Review all field entries, manage photo consent and sync conflicts |
| Viewer | Read-only access to what they're granted |

**Forgotten password:** staff can reset their own on the sign-in page with their email and a current authenticator code. An admin can also issue a one-time reset link from the Team page. A **lost phone** (no authenticator) needs an admin to issue a reset that includes setting up a new authenticator.

**When someone leaves:** disable their account on the Team page the same day. Their work and history stay; they can't sign in. Accounts are never deleted, so records keep their author.

**Good habits**

- Keep at least two admins so SRCA is never locked out.
- Give people the smallest role that lets them do their job.
- Never share a login. Each person has their own, and every important change is recorded in the audit log under their name.

## Everyday staff tasks

Everything staff do happens in the staff workspace at `/admin`, whose menu matches the tasks below. The **Overview** page shows what needs attention first: inquiries waiting for a reply (red after 5 business days), field entries to review, and site edits waiting to be published.

**Answer donors and partners (Donor & Partners)**

- Every inquiry from the website lands here as a lead, on a board by stage (New, In conversation, and so on) or as a list. A repeat inquiry from the same email joins the existing lead.
- Open a lead to see its inquiries, notes, giving history and assigned staff member. Add notes, move it to the next stage, or assign it to someone (CRM managers and admins).
- To reply, use **Contact this lead**: pick a message type, edit the draft, and open it in your own email or text app. Press Send there, then click **Record that staff replied** so the lead stops showing as waiting.
- Leads with no reply after 5 business days are flagged red; the **Replies: Overdue** filter lists them.
- **Donor updates** (link at the bottom of Donor & Partners): pick a period and the site drafts an update from approved field results, each figure linked to its report. Someone with publishing access approves it before it goes to donors.
- Admins can export leads to a spreadsheet (CSV).

**Publish website changes (Site content)**

- Edit page text, page photos, business profiles and stories. Changes are saved as drafts, a second person with publishing access reviews them, and only then do they go live. Every version is kept and can be restored.
- Turn on **Edit text** (top of the staff workspace) to click and change wording directly on the public pages.
- Stories and photos of people need recorded consent (a parent or guardian for a child). Withdrawing consent removes them from the public site at once.

**Review field reports (Review)**

- Approve or reject each field entry. Rejecting needs a short note so the field officer knows why. Only approved entries count toward the public results and map.
- **Sync conflicts** appear when two versions of an entry arrive; choose which to keep.

**Business pitches** and **University projects**

- Ideas sent from the Businesses page wait under Business pitches; they're private and never shown publicly.
- University projects (link at the bottom of Donor & Partners): post a problem for university teams, score applications on four criteria from 1 to 5, accept or decline, then track funded milestones and progress reports.

## Field app

Field officers record visits and results on their phones, with or without signal; entries wait safely on the phone and upload when a connection returns. Nothing reaches the public site until staff approve it.

**Set up a phone (once, with internet)**

1. Give the field officer a staff account with the **Field worker** role.
2. On the phone, open the site's `/field/` address and sign in.
3. Install it: on Android in Chrome, menu → **Install app** (or Add to Home screen); on iPhone in Safari, Share → **Add to Home Screen**.
4. Open it once while still online so it loads the list of projects and businesses.

**Record an entry**

- Choose the project or business, the type (visit, people served, or business numbers) and the date, then fill in the numbers.
- Add the GPS location, or say why it isn't available.
- Add photos if useful. If a photo shows people, record each person's name and who gave consent; a child needs a parent or guardian's consent.
- Press **Save**. The checklist beside Save shows anything missing. Saved entries stay on the phone, even if the app is closed or the phone restarts.

**Upload (sync)**

- When the phone is online, entries upload by themselves; **Sync saved entries** uploads straight away and shows a progress bar for each entry and photo.
- An entry leaves the phone only after the server has confirmed it and every photo. Sending twice never creates duplicates.
- **Don't uninstall the app or clear the browser's data while entries are waiting**, or they are lost.

**After upload,** staff approve or reject each entry under **Review**. Approved entries feed the public counters, the Impact map and donor updates; private notes and exact GPS points are never published.

## Online giving with Stripe

The Give boxes on Home and Get involved take one-time and monthly gifts through Stripe, and today they run in **test mode**: no real money moves, and the page shows the test card to use. SRCA switches to real gifts by connecting its own Stripe account.

**How a gift works:** the donor picks an amount and is sent to Stripe's secure page; card and bank details go to Stripe and never reach SRCA's servers. When Stripe confirms payment, the gift appears in staff **Donation history** and the donor is added to the CRM with a note. Bank transfers (ACH) take a few days to clear and are recorded only once the money arrives.

**Important: Stripe doesn't support businesses in the Solomon Islands.** The Stripe account must belong to an organization in a supported country, such as a US-registered charity or the founders' US giving organization, and gifts are paid to that organization's bank. If that isn't possible, SRCA needs a different payment provider. Decide this before going live.

**Switch to real gifts**

1. Create SRCA's Stripe account under the chosen organization and complete Stripe's business verification and bank details.
2. In Stripe, turn on the payment methods SRCA wants (cards, Apple Pay, Google Pay, Link, bank account), so they match the logos on the Give box.
3. In Stripe Workbench → Webhooks, add a destination for `https://<SRCA's domain>/stripe/webhook` listening to `checkout.session.completed` and `checkout.session.async_payment_succeeded`, with the **Snapshot** payload style. Copy its signing secret.
4. In AWS Secrets Manager, store the live **secret key** (`sk_live_…`, not the publishable `pk_` key) and the webhook signing secret (`whsec_…`). Connect them to the app as the environment secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`; the app's server role needs permission to read both.
5. Make one small real gift, check it in Donation history, then refund it from Stripe.

**Refunds and monthly gifts:** refunds are made in the Stripe dashboard. Donors cancel a monthly gift by contacting SRCA (the Terms page says so), and staff cancel the subscription in Stripe. SRCA still needs to set a refund policy; the Terms page says none is set yet.

## Keeping it running

The site needs little routine care: a monthly check of health and costs, a snapshot before every update, and prompt removal of people who leave. The person maintaining it should be comfortable with AWS and GitHub.

**Backups and restore**

- The database is backed up automatically every day. The course account keeps one day; in SRCA's account, raise retention to **7 days** or more.
- Photos are stored with versioning, so an overwritten or deleted photo can be recovered.
- **Take a manual database snapshot before every update.** It is the quickest way back if something goes wrong.
- To restore, always restore into a **separate, new** database, check it, then switch the app over. Never overwrite the live database. The staff workspace has a step-by-step walkthrough under Guide & settings → **Database backup & restore**.
- Practise a restore once after the move, so SRCA knows it works before it's ever needed.

**Deploying updates**

1. Changes are made in GitHub on a branch, reviewed in a pull request, and checked automatically (tests run on every pull request).
2. Take a database snapshot.
3. Package the merged code with `npm run package:aws`, upload it as a new version in Elastic Beanstalk, and run any new database migrations.
4. Check the environment is **Green**, the site loads over HTTPS, and one inquiry, field entry and gift go through.
5. If something breaks, redeploy the previous version from Elastic Beanstalk. Database changes are additive, so the older version still works.

**Monitoring (monthly)**

- Elastic Beanstalk health is **Green**; `/healthz` (the app is running) and `/readyz` (it can reach the database) both load.
- Server logs are kept for 7 days in CloudWatch.
- Check AWS Billing against the budget, and delete old snapshots.
- Run `npm audit` and update dependencies through a reviewed pull request.

**Security**

- Every staff account uses an authenticator app; AWS, GitHub and Stripe admins should too.
- Passwords and keys live only in AWS Secrets Manager, never in code, chat or email. Replace every one of them during the move to SRCA's accounts.
- The audit log (Guide & settings) records who changed, published, exported or deleted what. Review it if anything looks wrong.
- The HTTPS certificate renews by itself as long as its DNS record stays in place.

**Slack alerts (optional)**

The site can post a short alert to a Slack channel when a new lead arrives, a gift is recorded, or a lead is assigned. Alerts carry only the kind of event and a sign-in link, never names, contact details or amounts.

1. SRCA creates its own Slack workspace and a channel such as `#srca-alerts`, with a second workspace owner.
2. At [Slack app management](https://api.slack.com/apps), create an app in that workspace, turn on **Incoming Webhooks**, and add a webhook for the alert channel.
3. In the staff workspace, an admin opens Guide & settings → **Messages & alerts**, enters the workspace and channel names, pastes the webhook into the private field, turns alerts on and chooses which events to send.
4. Watch the delivery list there and the channel for the next real event. Failed alerts retry automatically up to five times.

Treat the webhook like a password: never paste it in chat, email, code or screenshots. To change channels, create a new webhook, save it, and remove the old one in Slack.

## Known limitations and decisions SRCA still needs to make

The site works end to end, but a few decisions belong to SRCA and a few features were deliberately left out or are still being verified. None of these stop the site from running.

**Decisions for SRCA**

- [ ] **Who holds payments.** Choose the organization in a Stripe-supported country that will own the Stripe account, or choose another provider (see Online giving).
- [ ] **Privacy notice details.** Name the privacy contact, set how long each kind of record is kept, and how privacy requests are handled. The worksheet in `docs/PRIVACY-APPROVAL.md` lists every question. Until then the Privacy, Terms and Cookies pages are labeled "Draft for SRCA approval".
- [ ] **Giving terms.** Set a refund policy, what happens to a gift for a sponsored need that is already fully funded, and any tax wording for donors outside the Solomon Islands.
- [ ] **Real content.** Replace the labeled example projects with SRCA's own, confirm the sponsor-a-need prices (today they are estimates), and add named contact people if wanted.
- [ ] **Account owners.** Name who holds the AWS, domain, GitHub and Stripe accounts (see Accounts and ownership).

**Limitations to know about**

| Area | Limitation | Workaround or next step |
| --- | --- | --- |
| Email | The site doesn't send email. Staff invitations, password-reset links and replies to inquiries are sent by staff from their own email. | An optional feature that emails inquiry confirmations and assigned-staff notices is built and parked on the `feature/inquiry-email` branch; it needs Amazon SES and a verified domain. |
| Email authentication | SPF and DMARC records couldn't be added on the course domain. | Add them on SRCA's own domain if email is turned on. |
| Field app on real phones | Offline recording and sync were tested in emulated Android and iPhone browsers, not yet on a physical low-cost Android phone. | Test with a real field phone before relying on it in the field. |
| Backup restore | Daily backups run, but a full restore rehearsal is still in progress. | Practise a restore after the move (see Keeping it running). |
| Monthly gifts | Donors can't cancel a monthly gift themselves online. | They contact SRCA; staff cancel it in Stripe. |
| AI features | Optional, and each staff member uses their own paid AI account. | Everything works without AI. |
| University board | No real problems are posted yet. | Post the first problem before sharing the page with universities. |

## Where to find more

The code repository holds the detailed technical documents; this guide links the ones an SRCA maintainer will need most. The links are relative, so they keep working when the repository is transferred.

| Document | Use it for |
| --- | --- |
| [README](../README.md) | Running the site on a laptop, the technology used, and the checks |
| [AWS setup](AWS.md) | Exact AWS settings, environment variables and deployment sequence |
| [Runbook](RUNBOOK.md) | Day-to-day operations, diagnosing problems, rollback, backup and restore |
| [Costs and decisions](COSTS.md) | Detailed monthly costs and why each part was built or bought |
| [Architecture](ARCHITECTURE.md) | How the parts fit together |
| [Roles and access](ROLES.md) and [Staff](STAFF.md) | Permissions, invitations and account recovery |
| [Content publishing](CONTENT.md) | What staff can edit and how review and publishing work |
| [Donations](DONATIONS.md) | How Stripe giving is wired and how to go live |
| [Privacy approval worksheet](PRIVACY-APPROVAL.md) | The privacy decisions SRCA needs to make |
| [Accessibility](ACCESSIBILITY.md) | Accessibility results and how to re-check them |

For the database itself, the [database diagram (ERD)](ERD.md) shows every table and how they connect, and `db/schema.sql` builds an empty database from scratch.

**Questions during the handoff:** contact the INTEX team 3-06 through Jackson McClean (product owner). Nick White led deployment and AWS, Tanner Mayfield the database, and Tye Buckley privacy and branding. The team are students and can't promise support after the course ends, so SRCA's own maintainer (Handoff plan, stage 1) is the long-term contact for the site.
