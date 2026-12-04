# Shared project instructions for coding assistants

This repository is the team's technical source of truth. Read this file, README.md, docs/ARCHITECTURE.md, docs/REQUIREMENTS.md, and docs/TEAM.md before changing code. Read docs/AWS.md before infrastructure work. Follow the current human task when it changes a recorded decision; explain and record substantive changes.

## Consistent stack

- Node 24 + npm + CommonJS JavaScript, Express 5, EJS, ordinary browser JavaScript and shared CSS.
- PostgreSQL with Knex migrations and parameterized queries; no browser-to-database credentials.
- Public pages, `/admin`, `/field/`, and `/api/field` belong to the same application and database.
- Keep route handlers small; use `src/services.js` for reusable transactional domain behavior and `src/security.js` for common guards. Extend these modules or add a clearly named module; never duplicate login, connection pools, approval logic, or styling per feature.
- Install dependencies through npm, commit package-lock.json, and explain any additional service or framework in the PR.

## Data and security invariants

- Only approved field data contributes to public results. People-served reports are service encounters, not unique beneficiaries. Employee/revenue reports are snapshots, not additive totals.
- Private notes, raw field GPS, contact details, consent names, credentials and MFA secrets must not be exposed publicly or sent to AI providers.
- Enforce admin/editor/viewer permissions on the server. Viewers never mutate records. CSV export is admin-only and audited.
- Every state-changing request requires a session CSRF token. Normal staff MFA cannot be skipped. The owner explicitly authorized one documented, operator-provisioned LIVE test Admin (login_name=test), password-only for at most seven days; see docs/TEST-LOGIN.md. Never broaden that exception or seed its password.
- Preserve submitted UUIDs across sync retries. An acknowledgement is the only reason to remove a device queue entry. New conflicting content must not overwrite the existing server record silently.
- Uploads remain private; publication always checks entry approval and all applicable consent. A withdrawn consent revokes public access. Do not expose permanent S3 object URLs.
- Production uses database TLS verification, secure HTTP-only cookies, scoped IAM roles, and Secrets Manager. Never commit `.env`, tokens, seed passwords, real beneficiary data, uploads, or database dumps.

## Schema and team workflow

- Start from current main on a feature branch. Do not overwrite someone else's unrelated work.
- New schema changes go into a new dated Knex migration. Coordinate table/field changes before parallel work; update the ERD/data dictionary, SQL export, affected forms, service functions, and tests together.
- Keep fixtures synthetic. Do not run integration tests against development, shared, or production databases; TEST_DATABASE_URL must identify a dedicated `_test` database.
- Run `npm run check` and relevant `npm test` cases; use `npm audit` after dependency changes. Record what actually ran. Do not invent manual tests, screenshots, client approval, accessibility compliance or AWS deployment success.
- Cover signed-in page navigation as well as APIs. Canonical URL redirects must match only their exact source path: Express string routes normally match both trailing-slash forms and can otherwise redirect the destination to itself.
- Update docs/REQUIREMENTS.md honestly: partial interfaces are not completed features. Keep AI-tool-specific instruction files as pointers here so rules do not drift.
- Before handing off, summarize behavior changed, why, checks, migrations, and remaining limits. Include a short reproduction/demo path. The team owns review, course submissions, Trello time tracking and FigJam evidence.
