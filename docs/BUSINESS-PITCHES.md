# Business idea pitches

Public visitors submit private ideas at `/businesses/pitch`; the receipt provides a unique BP- reference. A phone/WhatsApp number or email is required; email is normalized and optional. Pitches are not CRM contacts and never appear in public business profiles. `/businesses` displays initiative profiles and the latest approved business-metrics snapshot, not pitch records.

Staff use `/admin/pitches` and `/admin/pitches/:id`. Viewers read; editors/admins update status and the private staff note. Review requires the expected version, increments it, rejects stale updates with 409 and records an audit event. CSRF, consent, honeypot and rate limits remain server-enforced. See `src/pitches.js`, route handlers and existing integration coverage.

## Data dictionary

`business_pitches` is created by additive migration `202612010001_business_pitches.js`:

| Fields | Meaning / constraints |
|---|---|
| id, reference | UUID primary key and unique public receipt reference |
| submitter_name, phone, email | Required name; phone or normalized email must be present; private contact details |
| province, community | Required administrative area and optional community |
| title, idea, customers | Required idea title, description and intended customers |
| needs, startup_cost_sbd, jobs_estimate, experience | Optional support needs, nonnegative SBD cost, 0–1000 estimated jobs and prior experience |
| stage | idea, started or running |
| pillar_id | Optional foreign key to pillars.id |
| status, staff_note | New, Reviewing, Shortlisted or Not now; private staff review note |
| reviewed_by, reviewed_at | Reviewer foreign key to staff_users.id and timestamp |
| consented_at, created_at | Required submission consent and creation timestamps |
| version | Positive optimistic-lock number |

Index: status and created_at descending. The migration and generated `db/schema.sql` are authoritative for types and database constraints; server validation additionally constrains allowed fields and values. No pitches or personal data are seeded.

## Deployment and ownership

Run the incremental migration once through the approved private SSM/RDS TLS connection, selecting `srca_migrators` before DDL. That group owns the table and its default privileges grant `srca_app` SELECT/INSERT/UPDATE/DELETE. Runtime access to Knex metadata stays revoked. `db/schema.sql` is only for a new empty database, not for upgrading shared RDS. Never run test suites or schema resets against shared data.

Migration/deployment evidence and the pre-change snapshot are in DEPLOYMENT.md. Keep this additive table if rolling the application back; do not run the destructive down migration on shared records. The final normalization workbook and detailed ERD remain separate team deliverables. Physical-device and signed-in live staff acceptance remain separate from CI and the bounded deployment checks.
