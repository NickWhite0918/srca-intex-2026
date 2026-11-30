# Verification and acceptance

## Automated foundation checks

The Node/Supertest suite runs against a dedicated PostgreSQL database. It checks the page shells and a combined field-shell byte budget, real inquiry persistence and repeat-email matching, missing consent, escaped content, CSRF and access guards, viewer/editor export denial, MFA and token replay, concurrent idempotency, changed-payload conflict retention, ten entries with photo upload retries, approval gating, consent withdrawal, malformed photos and invalid metrics/dates.

Local verification on November 30, 2026: seven integration test groups passed using PostgreSQL 18; syntax checks passed; dependency audit reported zero vulnerabilities after updating Sharp. PostgreSQL 17 is the CI target and must pass CI before the foundation is merged. A desktop browser opened the local homepage successfully. These statements describe software checks, not student-authored course test findings.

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
