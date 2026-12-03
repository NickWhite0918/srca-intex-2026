# Verification and acceptance

## Automated foundation checks

The Node/Supertest suite runs against a dedicated PostgreSQL database. It checks the page shells and a combined field-shell byte budget, real inquiry persistence and repeat-email matching, missing consent, escaped content, CSRF and access guards, viewer/editor export denial, MFA and token replay, concurrent idempotency, changed-payload conflict retention, ten entries with photo upload retries, approval gating, consent withdrawal, malformed photos and invalid metrics/dates.

Verification on November 30, 2026: seven integration test groups passed locally using PostgreSQL 18. [GitHub CI also passed with PostgreSQL 17](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/46501303720), including syntax, integration, dependency audit and AWS source packaging. The local audit reported zero vulnerabilities after updating Sharp. YAML syntax checks passed. A desktop browser displayed the homepage and university inquiry form without console errors or horizontal overflow. The browser viewport override did not take effect, so mobile layout verification remains pending. These statements describe software checks, not student-authored course test findings.

The foundation uses [feature branch PR #1](https://github.com/NickWhite0918/srca-intex-2026/pull/1); retain its merged history for the course requirement.

## Live deployment checks · November 30, 2026

The Ohio deployment at https://srca.3-06.is404.net passed live HTTPS, DNS, HTTP redirect, `/readyz`, anonymous access denial, password plus MFA, inquiry-to-CRM persistence, idempotent field receipt, private S3 upload, approval publication and consent-withdrawal checks. Database reads confirmed the synthetic record was excluded again afterward. The synthetic staff account was deactivated, the synthetic inquiry marked Closed and field record Rejected; public counters returned to zero. No real client data or owner authenticator secret was used in the test.

AWS checks confirmed an encrypted private RDS instance, one-day automated backup retention, two ALB availability zones, standard app CPU credits, IMDSv2, private versioned S3 and secure runtime-secret references. The database operator tunnel was closed. This does not replace the physical-phone, restore, accessibility or final client handoff exercises below. See [deployment inventory](DEPLOYMENT.md).

## Field-page redirect correction · November 30, 2026

The first live smoke check exercised the field API and uploads but missed opening the authenticated field HTML page. The user found `/field/` redirecting to itself. Express's default [non-strict routing](https://expressjs.com/en/5x/api/application/#app.settings.table) let the earlier `/field` string redirect also match `/field/`. The correction uses an exact regular-expression source route for canonicalization.

Reproduced the self-redirect through the actual Express router before the change, then verified it reaches the field HTML handler after the change. [CI for the fix passed all eight integration groups](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/46510790866), including bare-path canonicalization, anonymous login redirection, authenticated field HTML and bounded redirect following. Local full DB tests were blocked by loopback connectivity during this correction; CI used real PostgreSQL. No cookies, staff accounts, queued records or production database schema were reset.

Deployed as `field-route-b4024f4`; Beanstalk reported successful completion and healthy status. Live `/field/` navigation in a separate browser profile reached the normal sign-in page without looping. That profile was not signed in, so authenticated field HTML was verified in CI rather than through the user's live session. The first smoke test's API coverage must not be represented as proof of every browser page.

## Required manual checks before claiming release readiness

- Fresh teammate setup from README, using a different local database and no help from the original machine.
- On a low-cost Android phone, install the PWA while online, then enter ten reports **with photos** in airplane mode. Close/reopen the app, reconnect, and verify ten entries and all photos appear exactly once in admin. Interrupt a photo upload and retry. Do not clear the browser's storage.
- Expire the staff session while entries are queued; ensure they stay saved and sync after re-authentication. Sign into another staff account and confirm the first account's drafts are not submitted as that person.
- Open an approved photo anonymously, withdraw its consent in another session, and confirm public access disappears after refresh. Private staff review remains available.
- Review two stale versions; a stale approval must receive 409. Compare a changed sync payload with the preserved server record; finish and test the resolution workflow before marking it done.
- Throttle a cold load to slow 3G: verify country-used pages are below 1 MB and primary content is readable within five seconds. A byte-count test alone is not the timing test.
- Test keyboard-only navigation, meaningful alt text, zoom/reflow, labels, focus visibility, validation errors and contrast. Do not claim full WCAG 2.2 AA based on styling alone.
- After AWS deployment: verify DNS, certificate, HTTP→HTTPS redirect, app/DB health, session continuity across app instances, Secrets Manager permissions, private DB/S3, and a real restore to an isolated database.
- Record the required staff handoff exercise: a non-developer publishes a page update, approves a field entry and exports CRM. Page publishing is not implemented in this first foundation, so the full exercise cannot pass yet.
- Once AI triage exists, evaluate at least 30 realistic inquiries and record accuracy, override behavior, service outage behavior, data sent and running cost.

Keep real screenshots and evidence in the appropriate course board/submission. Record failures and fixes honestly; never recreate before-sprint evidence after the sprint.

### December 2 supplemental release verification

| Workflow | Evidence | Remaining live acceptance |
|---|---|---|
| Public inquiry → CRM | Chrome on the deployed site selected the donor, university and business form types from their respective Get Involved links. Isolated integration coverage exercises persistence, repeat-email ownership/status, notes, assignment/stage, filtering and admin-only CSV. | Run the full workflow against the agreed live test account with clearly labeled data. Confirm expected notifications and clean up with the test coordinator. |
| Field app → public results | On the deployed impact page the Businesses filter became active and the empty state explained how reports become public. The current production view had zero approved sites. The isolated suite exercises ten photo entries, retry/approval, populated map details, and withdrawn versus consented photos. Team Trello evidence records offline close/reopen and sync in Android emulation. | Run on a physical Android with ten approved synthetic photo/report fixtures. Record air­plane mode, reopening, one sync receipt per record, approval/rejection, the populated map and a consent withdrawal. Remove or reject test reports after capture. |
| CMS → public page | Isolated integration coverage exercises draft privacy, publish/review, version history and story/photo consent. Live protected pages redirected to sign-in in the current test session. | With an independent reviewer, use the handoff guide to publish and revert a harmless test update. Capture the draft, published version and history. |

The full [release QA card](https://trello.com/c/QBeVvZwm) also requires real-user observations and five planned changes with actual dispositions. Those are pending. The Chrome checks above exercised public controls only.

### December 2 database recovery evidence

The RDS console in Ohio showed automated backups enabled with one-day retention and exposed a point-in-time restore form. The operator role could not see Billing or Budgets. No RDS target was provisioned in this check.

A separate local PostgreSQL 18.6 rehearsal used `pg_dump -Fc` and `pg_restore --exit-on-error` with synthetic data. The backup captured 20 migrations, three pillars, three initiatives and one contact. The restored copy retained the contact's earlier Contacted status after the source changed to Closed. From restore start through application verification took 1.33 seconds. The app returned 200 for readiness and the impact page, then accepted a test inquiry into the restored database only. These timings apply to the local fixture. Record RDS timing and actual recovery-point evidence after the AWS rehearsal.

## CRM pipeline verification — 2026-11-30

On the CRM feature branch, npm ci, npm run check, npm audit --audit-level=high (zero vulnerabilities), all 15 integration groups against an isolated local PostgreSQL 18.6 database, and npm run package:aws passed. This includes the original eight groups and seven CRM groups for create/edit, related people, role/CSRF guards, two-session stage conflicts, archive/reopen, confirmed deletion, more than 200 records, legacy migration/SQL import, inactive-owner retention and inquiry/deletion races.

The browser suite passed actual password/MFA sign-in and CRM pages in desktop Chromium 158 and iPhone 13 WebKit emulation: create, notes/related people, desktop drag/drop, keyboard/touch stage forms, failed requests, stale tabs, reload persistence, archive/reopen and confirmed deletion. A WebKit page-overflow failure was corrected with containment of the board scroller and retested. Authenticated board Lighthouse accessibility scored 100 using Lighthouse 13.6.0. This score is scoped to the tested CRM board, not a declaration of full-site WCAG conformance.

Synthetic screenshots/results and a report with authentication headers removed are emitted under artifacts/crm-qa; CI uploads these as crm-browser-evidence. Physical iPhone/Android checks and independent team acceptance remain pending. No production/shared database was used, migrated or cleared by these checks. See CRM.md for migration and demo instructions.

## Selected review verification — December 3, 2026

The final focused run on fresh dedicated `srca_review_final_test` passed 37 field/recurring-gift/triage/staff/proposal/review regression groups, followed by six selected public-form/photo/self-service-recovery groups. This is not a claim that the entire suite was rerun locally. Desktop Chromium and iPhone WebKit field-shell checks passed expandable GPS/photos/private notes, save-attempt validation, keyboard use, local offline saving and multiple-project behavior. These are browser simulations, not a physical phone test. Prettier is a pinned development-only tool; npm installation audit reported zero vulnerabilities. The regenerated ERD has 74 tables/115 foreign keys. Live migration/deployment and human handoff acceptance require separate release evidence.

Late PR #90/#91 integration: 25 focused project/map/recurring/review and recovery-function cases passed on fresh `srca_review_integrated_test`; two selected public-shell/Admin-recovery cases also passed. The inline recovery function is generated from canonical CommonJS source and its equality is checked by npm run check. Dependency installation audit again reported zero vulnerabilities. No live restore or cleanup is claimed. Earlier browser evidence applies to the unchanged field flow; the repository workflow supplies release validation of the final combined head.
