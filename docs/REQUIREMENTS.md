# Requirements and honest status

Source: [official Fall 2026 brief](https://intex.schuetzler.net/projects/intex-f26), reviewed 2026-11-30, and Nick's 50-feature list. This checklist describes the initial foundation. A page shell or database table does not mean the complete feature is delivered.

**Core path:** public inquiry → CRM → field record/photos → review → approved public results. Add features in small branches through these shared modules.

| # | Feature | Foundation status / next work |
|---|---|---|
| 1 | Logo variants | Team logo in use: compact mark (header, favicon, app icons) and full logo (footer, About), built by scripts/build-logos.js; one-color black/white versions, editable source files and client approval still needed |
| 2 | Brand guide | Site palette taken from the logo (navy #0b2a5b, royal blue #1650b0, island green #1e7b34, sun yellow #f6bd16), text pairs checked at 4.5:1+; written guide, typography choice and photo direction needed |
| 3 | Home | Hero with donate box (one-time/monthly online gifts through Stripe Checkout, confirmed by the server and a signed webhook, recorded once with a CRM donor note; falls back to a prefilled donor inquiry without a key; tested in Stripe test mode, live keys need SRCA's own Stripe account — see docs/DONATIONS.md), sourced program figures, stacking pillar panels with CSS scroll transitions, approved-data counters, get-involved paths; photos are SRCA’s own, shared by SRCA for this site (Home, Our work with a home-repair before/after slider, About founders and team, Impact and Get involved banners), built from the originals by scripts/build-photos.js with alt text in src/content.js; originals stay outside the repository |
| 4 | About | Mission, who we serve, how needs are found, how it's run, Solomon Islands context/history, pilots; board/leadership and client review pending |
| 5 | Our Work / pillars | Pillar overview and per-pillar detail from the client deck, plus database-driven projects and approved results; photos and success stories pending |
| 6 | Impact Map | /impact-map is the impact page: live approved totals; a custom interactive island map (static SVG from public-domain Natural Earth province outlines via geoBoundaries, built by scripts/build-map.js) with approved project and business sites at project-level coordinates, focus-area and project/business filters, a details panel with the newest consented photo, keyboard and no-JS fallbacks; approved results by focus area beside program figures; a card for every site with approved results; consented field photos (withdrawn consent removes them); and a "how we count" explainer. Home shows a small map preview linking to it. Integration tests cover approval gating, private-note exclusion and photo withdrawal on this page |
| 7 | Our Businesses | /businesses: the "job first, then a business" model, a profile per SRCA business (what it does, locality, latest approved snapshot of people employed, hours and monthly revenue) plus the planned pilots, and a "Pitch your business idea" path. Pitches (/businesses/pitch, migration 202612010001_business_pitches) take a phone or email, province and the idea; they get a BP- reference, stay private, and staff review them at /admin/pitches (viewers read, editors set status and notes with version checks, audited). Business start dates and a self-sufficiency measure still need data fields |
| 8 | Accountability | Charitable trust registration (CT 134 of 2026), funding and financial oversight from SRCA's Company Profile, how families are identified, the four-step review path for field results, live approved counters and figure sources; annual report, financial statements and board documents pending from client |
| 9 | Get Involved | Separate donor/funder, university and business paths (src/content.js `involvement`), each ending at the inquiry form with its type and a likely support type prefilled (`/contact?type=…&support=…`), plus a general path; each path shows its contact team (e.g. "Our university partnerships team"); individual names can be added in src/content.js once SRCA approves them |
| 10 | University board | Shell only; board/application workflow pending |
| 11 | Contact | Contact team cards (src/content.js `contacts`; team names until SRCA approves individual names), which switch the form type in place, beside the inquiry form; type-specific fields shown only when they apply; required consent, optional newsletter, honeypot, CSRF and rate limit; field-by-field server errors with an error summary that keep typed values; valid inquiries create or update a CRM contact (status New) with the inquiry, focus areas and support types in one transaction; receipt names who will follow up. Integration test covers prefill, rejected input and CRM persistence |
| 12 | Secure login / MFA | Scrypt password + required TOTP enrollment/login; admin invitation links let each recipient set a private password and MFA; password/lost-authenticator recovery pending |
| 13 | Roles | Protected Admin; editable/reusable non-admin page/action roles; confirmed personal exceptions, session invalidation, read-only role preview and scoped lead/field reads. CSV/delete/staff/settings stay admin-only. See ROLES.md |
| 14 | Lite CRM | Board/list, search, paginated filters, create/edit, archive/restore and confirmed admin delete; acceptance evidence in CRM.md |
| 15 | Notes / additional contacts | Notes plus related-person create/edit/admin removal; related people share the parent pipeline |
| 16 | Ownership / pipeline | Primary owner plus manager-assigned view/edit collaborators; assigned/shared scope enforced in searches/counts/APIs/direct links; five stages, version checks and archive-repeat reopening retained. Internal Donors & partners directory reuses CRM/gift history; no donor portal. See ROLES.md |
| 17 | Filtering / CSV | Shared board/list filters, 50-row pages/load-more, accurate counts; audited all-record admin CSV with archive flag and formula neutralization |
| 18 | Auto-reply / notifications | Editable per-type email/text drafts open in staff apps; configurable arrival/assignment Slack outbox with retries and admin handoff controls. Separate SRCA workspace posting verified; new join/open-channel guidance is restricted to Contact leads permission, with a privately configurable invite link. Automatic customer sending and verified email domain remain separate; see COMMUNICATIONS.md |
| 19 | Spam / rate limits | Honeypot and shared PostgreSQL rate limits; operational monitoring pending |
| 20 | Repeat submitter | Normalized primary email matches; active repeat preserves owner/status; archived repeat restores New and retains owner/history |
| 21 | No response in 5 business days | Staff response timestamp working; business-day calculation, flags and mail integration pending |
| 22 | CRUD on all tables | CRM profile/related-person management and guarded deletion implemented; non-CRM table CRUD and final QA still pending |
| 23 | Site drafts / publishing / history | `/admin/content`: page-section headings and introductions on seven public pages, business profiles and stories saved as numbered drafts; draft → in review → published, where an editor can't publish their own version (another editor or an admin must); signed-in staff preview; full version history with changed-field highlighting and restore-as-new-draft; take offline; viewers read-only; CSRF, optimistic versions and audit events. Stories need recorded consent, and their photos must pass the public photo consent checks. See docs/CONTENT.md. Not yet: rich text, scheduled publishing, editing program figures in src/content.js, live deployment |
| 24 | Story / photo consent | Photo records capture subject, consenting adult/guardian, child status, date, linkage and consent version. Stories use the existing draft/review/publish history and separate structured consent records; publishing requires active consent and guardian consent for children. Dedicated `_test` coverage passes; staff/browser acceptance review remains pending. |
| 25 | Withdrawal | Editors/admins can withdraw linked photo or story consent. Public photo/media and story list/detail queries immediately exclude withdrawn material; audit events and dedicated `_test` integration coverage pass. Retention/purge policy and live deployment verification remain pending. |
| 26 | Review / approval | Pending entries, completed-upload gate, approve/reject, version check, audit |
| 27 | University scoring / funding | Pending |
| 28 | Offline PWA | Manifest, icons, scoped offline shell; physical Android install test pending |
| 29 | Results / photos / GPS | Type-specific form and schema; manual GPS or unavailable reason; private notes |
| 30 | Offline save / sync | IndexedDB queue, stable UUID, account checks, retry on reconnect; phone exercise pending |
| 31 | Photo upload / resume | Compressed queued blobs retry independently; whole-file retry, no byte-range resume |
| 32 | Conflict resolution | Identical retry receipt; a changed version is kept once per distinct payload (device retries don't add records); `/admin/conflicts/:id` compares both versions with differences highlighted, and editors keep the current version or use the field version with an optional note (audited `field.conflict-resolved`). Using the field version sends the entry back to review and keeps a snapshot of the replaced values; the device learns the decision on its next sync. Photo uploads resume in 256 KB chunks from the server's byte count (`photo_uploads`, tus-style offsets) and finish exactly once. Physical-phone check still pending |
| 33 | Approved results / as-of | Approved active projects only; visits/served encounters and dated business snapshot |
| 34 | Mobile first | Responsive shared CSS; full device review pending |
| 35 | Under 1 MB first load | Automated static/HTML budget passes; measured mobile cold-load evidence pending |
| 36 | Image compression | Browser resizing and server-validated WebP conversion |
| 37 | Slow 3G | Small local assets; throttled timing and phone evidence pending |
| 38 | AI triage | Pending provider, human review, 30 labeled test cases, evaluation |
| 39 | Triage override logging | Audit infrastructure exists; triage-specific workflow pending |
| 40 | Draft replies | Pending; human must approve sending |
| 41 | Donor drafts from field data | Pending; use approved data and review before sending |
| 42 | HTTPS / audit | Live ACM HTTPS and HTTP redirect verified; workflow audit events working |
| 43 | Threat model | Initial model in SECURITY.md; team review and residual-risk sign-off pending |
| 44 | Daily backups | Live daily RDS automated backups with one-day retention (free-plan limit); restore exercise pending |
| 45 | Privacy / form consent | `/privacy` publishes a clearly labeled, versioned draft. Inquiries and pitches require consent and retain the accepted notice version; newsletter remains optional and records its opt-in time. The [approval worksheet](PRIVACY-APPROVAL.md) lists the contact, retention and final-approval decisions SRCA still needs to make. |
| 46 | WCAG 2.2 AA | Labels, landmarks, keyboard-oriented forms; full audit and corrections pending |
| 47 | SPF / DKIM / DMARC | Pending sender-domain access; professor DNS portal currently supports only A/CNAME |
| 48 | Build vs buy | Initial comparison in DECISIONS.md; refine vendor costs and operational fit |
| 49 | Running costs | Small AWS configuration/estimate in AWS.md; measure after deployment |
| 50 | Handoff | README, team/AI guide, architecture, schema SQL, deployment and runbook; client handoff pending |

## Course constraints and evidence still required

- PostgreSQL on RDS/Aurora, Elastic Beanstalk, separate nonoverlapping VPC excluding `10.10.0.0/16`, ALB in at least two AZs, custom DNS, HTTPS redirect, Secrets Manager injection into EB environment.
- New VPC deployed at `10.20.0.0/16`; live AWS/DNS/security checks are in DEPLOYMENT.md. Never modify the existing lab's database, application, network, or DNS records.
- Feature branch merged through a PR: preserve the foundation PR URL and use the same workflow afterward.
- Database normalization workbook must show each required normal form plus surrogate-key tab. Migrations, `db/schema.sql`, and this repository's diagram do **not** replace that workbook or the final ERD.
- Sessions demonstrate cookies. External APIs: the server calls ExchangeRate-API (USD→SBD estimates on business revenue, pitch costs and the staff dashboard) and Open-Meteo (a three-day field forecast for the Honiara base and approved sites on the staff dashboard), with timeouts, caching and fallbacks; see docs/EXTERNAL-APIS.md. Staff dashboard metrics: CRM contacts, entries awaiting review, approved entries, new pitches, plus the live rate and forecast. Still needed: a screenshot of the live dashboard after deployment for the final ZIP.
- Show real Android offline capture of ten records/photos, reconnect and sync without duplicates; attach actual evidence. Verify slow-3G load, accessibility, backup restore, security configuration, AI evaluation and disclosure.
- Daily Scrum artifacts/screenshots/time tracking, Trello and FigJam updates remain team work. Do not fabricate evidence or mark planned features complete.
- Written brief says Thursday **December 3, 2026, 11:59 p.m.**, presentations Friday December 4. An older Canvas snapshot referenced Friday 11 a.m.; follow the earlier written deadline unless the instructor clarifies.
