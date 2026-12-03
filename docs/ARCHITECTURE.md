# Architecture and data flow

## Chosen foundation

One Express process serves EJS public/admin pages and a small JavaScript PWA. PostgreSQL is the shared data authority. This keeps a four-person team on the same stack and avoids a separate frontend API deployment. Public routes, staff routes and field JSON routes call common domain services; do not build three independent applications.

```mermaid
flowchart LR
  Visitor[Donor or partner] --> Public[Public EJS pages]
  Public --> Inquiry[Inquiry service]
  Inquiry --> DB[(PostgreSQL)]
  Staff[Staff + MFA] --> Admin[Admin EJS pages]
  Admin --> DB
  Phone[Field PWA] --> Queue[(Device IndexedDB queue)]
  Queue -->|Reconnect / retry UUID| API[Authenticated field API]
  API --> DB
  API --> Media[Private photo storage]
  DB --> Review[Staff review + consent checks]
  Review --> Approved[Approved result projections]
  Approved --> Public
```

## Modules and contracts

| Area | Entry points | Rule |
|---|---|---|
| Public | `/`, `/our-work/:pillar`, `/businesses`, `/impact-map`, `/stories`, `/contact`, `/privacy` | EJS escapes content; public totals query only approved records; public stories also require active consent. |
| CRM | `POST /inquiries`, `/admin/contacts` | Normalize email; keep repeat inquiries separately; preserve existing owner/status; retain the privacy-notice version and optional newsletter opt-in time. |
| Auth | `/login`, `/login/mfa`, `POST /logout` | Password + verified authenticator code; PostgreSQL session; server roles. |
| Field bootstrap | `GET /api/field/bootstrap` | Staff identity, active initiative list and current CSRF token; no-store. |
| Field submission | `POST /api/field/entries` | Client UUID; transaction; identical retry returns receipt; changed payload returns 409 and retains a conflict. |
| Photo sync | `PUT /api/field/entries/:entryId/photos/:photoId` | Existing owned entry/placeholder, bounded image body, server validation/compression; idempotent receipt. |
| Review | `POST /admin/entries/:id/review` | Admin/editor; expected version; pending photos block approval; audit every decision. |
| Withdrawal | `POST /admin/consents/:id/withdraw` | Hide every linked public photo immediately; keep private review/audit evidence. |
| Story consent | `/admin/content/:id/story-consents`, `POST /admin/story-consents/:id/withdraw` | Content-publishing stories retain draft/review history; structured private consent records gate public display and guardian consent is required for children. |

The field POST accepts `id`, `initiativeId`, `type`, `date`, typed metrics, GPS or an unavailable-location reason, a private note, `photos[]` metadata and `consents[]`. See `validateEntry` for exact validation. Photo metadata uses `{id, altText, hasPeople}`; consent records use `{id, personName, consentedBy, subjectIsChild, guardianConsent, consentedAt}`. All IDs are UUIDs generated once on the device. The server supplies staff identity, review state and timestamps; clients cannot approve their own payload by setting a JSON field.

## Database

Migration `202612010006_consent_privacy_integration` adds policy-version records to inquiries and pitches, newsletter opt-in timestamps, child/guardian and versioned photo consent, plus `story_consents` connected to existing content-publishing story items. Relationships use foreign keys and surrogate keys. Multi-selects are join tables. Scalar metrics are explicit typed columns. Money uses fixed precision and the field business form labels revenue as SBD.

[ERD.md](ERD.md) is a generated diagram of every current table, column, key and relationship (`node scripts/erd.js <database-url>`). The executable schema is the migration history. `npm run db:sql` exports the current foundation create-and-populate SQL for a **new empty** database; it does not replace incremental migrations on an existing database. The final 1NF→2NF→3NF workbook, surrogate-key tab, and detailed ERD remain separate IS 402 deliverables; this starter schema does not claim that process is complete.

People-served totals sum service reports, not unique persons. Visits count approved visit entries. Business employee/revenue displays use the most recent approved dated report, not a sum of snapshots. Public locations are initiative-level coordinates rounded to two decimals in outgoing map links; private entry GPS never goes into the public pages. Staff notes and consent names stay private.

## Offline behavior

The `/field/` service worker caches only the static field shell and its assets. IndexedDB holds the active reference list and complete queued records with photo Blobs. It never caches admin HTML, authentication endpoints, API responses or public media. The same queue module runs in the page and Background Sync worker; foreground/manual retry works when Background Sync is unsupported. First use and staff authentication require a connection.

An entry leaves the device queue only after metadata and every photo have a successful server receipt. A dropped response can be retried with the same UUID without duplicating data. Photos upload in 256 KB chunks and resume from the server's byte count after an interruption (`src/field-uploads.js`, `photo_uploads`). New conflicting content is preserved, and staff compare and resolve it at `/admin/conflicts/:id` (see REQUIREMENTS #32). Browser data clearing, private-mode storage restrictions, device loss and lack of a device screen lock remain operational risks; the physical-phone test is mandatory before claiming completion.

## Planned AWS deployment

Internet → DNS CNAME → public Application Load Balancer in two public subnets → Beanstalk nginx/Node instance(s) → private RDS PostgreSQL. Private S3 stores photos. ACM terminates HTTPS. Secrets Manager supplies runtime secrets through Beanstalk environment properties. CloudWatch collects bounded-retention logs. One app instance and a Single-AZ database reduce demo cost; the app configuration can scale into both availability zones. This is not database failover redundancy.

Use a new `10.20.0.0/16` VPC in Ohio. Existing school lab resources use different CIDRs and are not part of this application. Details, deployment prerequisites, and cost assumptions are in AWS.md.

## CRM pipeline extension

[CRM workflow, interfaces and data dictionary](CRM.md) describes the additive CRM migration, related people, sender snapshots, version-checked stage changes and archive/delete behavior. HTML routes and board JSON share src/crm.js; src/routes/crm.js mounts within the existing staff application. The public inquiry transaction reopens archived primary-email matches and advances contact versions.


## Private business pitches

Online gifts go through Stripe Checkout (`src/donations.js`): the server creates the session with a secret key from the environment, confirms payment with Stripe, and records each gift once (`donations`), from the thank-you page or the signed `/stripe/webhook`. The server also calls two keyless public APIs, for exchange rates and field weather (`src/external.js`). See [donations](DONATIONS.md) and [external APIs](EXTERNAL-APIS.md).

Staff edit public page text, business profiles and stories at `/admin/content` through `src/publishing.js`. Every save is a numbered revision in `content_revisions`; a revision is published only after review by a different editor or an admin, and public pages read only published revisions (signed-in staff can preview a draft with `?preview=`). See [content publishing](CONTENT.md).

Public `/businesses/pitch` submissions use `src/pitches.js` and a separate private `business_pitches` table. Staff review at `/admin/pitches` uses role guards, CSRF, optimistic versions and audit events. Pitches do not become public business listings or CRM contacts. See [workflow and data dictionary](BUSINESS-PITCHES.md); migration history and the generated SQL export include the additive table.

## Staff lifecycle

Admin-only `/admin/staff` uses `src/staff.js` transactions for invitations, replacement/revocation and version-checked access changes. `/staff/accept` binds a one-time invitation to password setup, then reuses the existing mandatory MFA flow. Invitation digests are stored in `staff_invitations`; role/status changes increment a staff session epoch to revoke authenticated and pending sessions. Manual private-link delivery works without an email provider. See [workflow, security, migration and data dictionary](STAFF.md).

## Communication drafts and Slack alerts

`src/communications.js` captures minimal outbox events in the same transaction as intake/creation, donations or owner changes; the Node server separately drains the queue. Admins manage encrypted Slack connection details, event switches and versioned message templates at `/admin/communications`. Customer contact opens editable email/text drafts in staff apps; no server-side customer sending occurs. See [COMMUNICATIONS.md](COMMUNICATIONS.md) for schema, privacy, setup and handoff. Staff review embeds recorded GPS through OpenStreetMap while keeping coordinates private to authenticated review.


## Staff permissions and relationship scope

[Roles and record access](ROLES.md) describes the incremental permission schema, fixed Admin bypass, custom roles/personal exceptions, read-only role preview, SQL-scoped CRM/donor/field reads, transactional authorization, named lead collaborators, internal donor directory and contact-permission-gated Slack onboarding. Server guards and queries enforce access independently of navigation. No new identity provider or framework is introduced.

[Compact admin work pages](ADMIN-NAVIGATION.md) consolidate tools into actual shared tables, filters and expandable controls. src/admin-pages.js composes permitted data from existing services; src/admin-navigation.js exposes only eligible main pages. Legacy index URLs reuse the same surfaces behind their original guards. Migration 202612020001_donation_leads permits missing donor email and backfills unlinked gifts; normalized present emails remain unique. Navigation visibility never grants record or action access.

## December 1 integration

The subsequent team release integrates PRs #27–#35 (all current Nick/Jackson updates, excluding Tye's separate UI/logo work). It retains the permission-aware admin sections alongside the newer scoped Overview, password recovery, sponsorship designations, editable consent text, field offline fixes and response compression. Incremental migrations 011 (content key uniqueness per kind), 012 (nullable donation designation) and 013 (staff password-reset links) follow migration 010. See [staff recovery](STAFF.md), [donations](DONATIONS.md), [navigation](ADMIN-NAVIGATION.md) and the regenerated schema/ERD. No website roles or lead assignments are changed.

Teammate PRs #20/#21/#22 are adapted to capability-based access. New migrations 008 (page photos), 009 (resumable uploads/conflict decisions), and 010 (role deletion metadata) run after the existing 007 permissions migration. Original unapplied PR timestamps were renumbered; do not run the old files. PR #24 privacy/consent work is consolidated into migration 006 and the existing content_items/content_revisions/story_consents(content_item_id) workflow, with optional approved field-entry linkage. No parallel stories table is installed. Existing stories can remain unlinked. Historical consent versions stay unchanged.

Role deletion is admin-only and recoverable. Assigned staff (including disabled accounts) require a reviewed non-Admin replacement; personal exceptions remain, sessions are invalidated, and outstanding invitations are revoked. Restoration re-enables the role only. Admin remains immutable. No role or staff assignment changes during migration.


## Inline interface wording

Public and admin templates bind fixed wording through `ui`, with definitions discovered by `src/site-copy.js`. `src/inline-copy.js` resolves only allowlisted existing page fields; `/api/content/inline` saves through `src/publishing.js`, retaining CSRF, current transactional authorization, version conflicts, numbered history and publication rules. Admin-interface definitions are Admin-only on read, preview and every mutation path. `/api/content/inline-section` discovers fields only inside already marked public content sections; no record values become content bindings. `public/edit-mode.js` controls plain-text editing, local failure preservation and Browse/use forms. No schema/dependency changes or new external services are involved. [CONTENT.md](CONTENT.md) documents behavior and evidence limits.

The optional [personal AI panel](EDITOR-AI.md) uses each editor's encrypted, session-scoped provider key. Wording mode retains fixed adapters, record exclusions and versioned draft application. [Code mode](SITE-CHANGES.md) adds `src/site-changes.js`, `src/site-github.js` and `src/routes/site-changes.js`: bounded source selection/patch generation, GitHub App PR creation, exact-head/current-main checks, explicit approval by any `content.edit` user and fixed GitHub Actions deployment. Provider prompts exclude integration credentials and production records. Minimal proposal/revision metadata reuses audits; generation jobs are process-local. Code executes only in isolated GitHub validation/build and after explicit approval in deployment/runtime, never as arbitrary shell commands in the web request. Owner App/Secrets Manager/OIDC setup is required; no application schema/new package or shared provider key is introduced. Subscription OAuth remains separate.

## Public sections and field guidance

The five main public tabs are Home, Our work, Impact, About and Get involved. Our work switches between Programs and Businesses; Impact between Map/results and Accountability; About between organization content and consented Stories. Query-selected views reuse existing handlers/templates and publication/consent checks; legacy URLs and detail links remain available. About drops duplicate program figures, pilot listings and the home-page quotation. Detail pages are not concatenated into long landing pages.

Field report types retain existing contracts: visit, people_served, business_metrics. New instructions explain SRCA activities, encounter counting and dated business snapshots. Business reports offer business initiatives only and ask staff to explain the hours/revenue period in the private note. This does not introduce a new reporting-period data field or validate a monthly accounting close. Offline shell v12 refreshes assets without clearing IndexedDB or changing queue receipts.

Optional customer automation uses src/customer-messages.js and a separate transactional outbox, worker and signed Twilio callbacks. Provider keys and frozen reply payloads are encrypted with a purpose-derived existing root; no provider secrets enter model context/audit/UI. Donor & Partners holds Admin sender setup; per-lead preferences reuse crm.contact and owned/shared edit scope. See COMMUNICATIONS.md. The four primary role choices are presentation plus an unassigned Manager row; no existing permission/assignment is rewritten.


## Activity capture and remembered field devices

See [FIELD-APP.md](FIELD-APP.md) for version-2 activity contracts, additive migrations 004/005, legacy receipt compatibility and field-only 30-day credentials. Only the field routes accept remembered credentials; they never grant a full admin session. Staff email notices reuse the existing Resend outbox, avoiding a second acknowledgment sender. Existing staff deletion stays recoverable.

Current December 3 review changes, ownership rules, migration ordering and acceptance limits: [Selected review improvements](REVIEW-IMPROVEMENTS.md).
