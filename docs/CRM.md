# CRM pipeline and record management

## Workflow

The default staff CRM is a five-column board: New, Contacted, In conversation, Partner/Donor, Closed.
Each card is one existing primary contact/relationship; related people share its owner/stage and are not independent leads.
The Board/List toggle, search (name/email/organization), type/status/pillar/owner filters and archive view share the same query rules.

Admin/editor can create/edit profiles, change stages/owners, add/edit related people, add notes, record replies, archive and restore.
Viewer is read-only. Only admins can export CSV or permanently remove a primary record or related person.
CSV explicitly exports all active and archived primary records, with an archived_at column and existing formula neutralization.

Drag cards on desktop or use Move to + Move on touch/keyboard. Stage saves persist first, then refresh the filtered board.
A request failure leaves the card in its original column. A stale version returns 409 and refreshes the latest board.
Each column initially loads 50 cards; Load more continues through all results. List pages hold 50 records. Counts reflect all matches, not just loaded cards.

Archive retains inquiries, notes and related people. Manual restore preserves the previous stage.
A public inquiry matching an archived primary email automatically restores the existing contact to New, retains its owner/history, and audits the reopening.
Active repeat inquiries preserve owner/stage. Every new inquiry advances the contact version so a stale delete/edit cannot ignore newly received history.
Only primary emails participate in public repeat matching. Related people are supporting contacts; their email is not an alternate intake identity.
Primary emails are normalized and unique. Historical inquiry sender snapshots do not change when a profile email/name changes.

Permanent primary-record deletion is available only after archival. The confirmation page lists inquiry/note/person counts and requires the exact primary email.
The service locks/checks the current version, deletes dependent CRM rows transactionally, and retains an audit event with counts and IDs, not copied PII.
A new inquiry arriving after the confirmation page invalidates that confirmation version.
Notes and original inquiry/consent history remain read-only apart from adding a note or recording that staff replied.

## Incremental data model

Apply 202611300002_crm after the foundation migration; never edit/re-run the foundation on shared data.

| Table | Addition |
|---|---|
| contacts | version (positive integer, starts at 1), updated_at, archived_at, archived_by → staff_users |
| contact_people | UUID id, contact_id → contacts, display_name, organization_role, optional normalized email, phone, created_at/updated_at; name and at least one contact method required; email unique within parent |
| inquiries | sender_name, sender_email, sender_snapshot_source (submitted or legacy_contact) |

~~~mermaid
erDiagram
  STAFF_USERS ||--o{ CONTACTS : owns
  CONTACTS ||--o{ CONTACT_PEOPLE : includes
  CONTACTS ||--o{ INQUIRIES : receives
  CONTACTS ||--o{ CONTACT_NOTES : retains
  STAFF_USERS ||--o{ CONTACT_NOTES : authors
~~~

Migration backfills old inquiry identities from the best available current profile and marks them legacy_contact.
Those values are not claimed to be the original submitted identity.
During a rolling deployment, old-app inserts may leave these identity fields empty and are also marked legacy_contact.
New-app submissions explicitly write submitted snapshots; a database check requires the identity fields for submitted rows.
The additive migration preserves existing profiles, relationships, owners, stages, inquiries and notes.

## Interfaces

- GET /admin/contacts: board default; view=list for table; q/type/status/pillar/owner/archive/page filters. owner=unassigned is supported.
- GET /api/crm/board: refreshed server-rendered board/counts. GET /api/crm/contacts: paged escaped card fragments and total/hasMore.
- POST /admin/contacts: create. GET /admin/contacts/:id/edit and POST /admin/contacts/:id: edit.
- POST /api/crm/contacts/:id/stage: JSON {status, version}, session + X-CSRF-Token; returns canonical id/status/version.
- POST /admin/contacts/:id/stage: equivalent HTML-form fallback.
- POST /admin/contacts/:id/archive or /restore: expected version.
- Related-person and note forms are under /admin/contacts/:id/people and /notes.
- GET/POST /admin/contacts/:id/delete: admin confirmation and version-checked permanent deletion.

All mutations use the existing session/MFA, CSRF, role and audit mechanisms.
Related-person/note changes, profile changes and archival all advance the parent version.
No new runtime service or frontend framework is introduced.

## Verification and demo

Run npm run check and npm test against a dedicated TEST_DATABASE_URL ending in _test.
Run npx playwright install --with-deps chromium webkit, then npm run test:browser against that same isolated test database.
The browser suite creates synthetic accounts, signs in through password + MFA, and exercises real pages in desktop Chromium and iPhone WebKit emulation.
Playwright 1.65.0 and Lighthouse 13.6.0 are pinned dev-only tools, not runtime services.
CI uploads synthetic screenshots, a sanitized authenticated Lighthouse accessibility report and result summaries under artifacts/crm-qa.
Emulation is not a physical iPhone test. Physical-device testing and independent team acceptance remain required before Done.
No integration/browser test may target the live/shared database.

Demo: create a contact and assign an owner → add note/related person → move board card → open second tab and demonstrate stale-save protection → archive → submit a new inquiry from that email → verify New and retained history → archive and review deletion as admin.

For deployment, back up first, migrate as the database owner, then deploy the same reviewed commit. Runtime remains the least-privilege app role.
The SQL export now includes all ordered migrations for a NEW EMPTY database; it must never be applied to a populated database.
A rollback migration drops new CRM fields/related-person data; do not run it on shared data as an automatic recovery step.
Email sending, AI drafts and five-business-day overdue automation remain separate work.

## Compact Donor & Partners workspace

Board/list is a view control beside the filters, not separate navigation. Donors/partners and repeat donors are filters on the same scoped lead set. Live giving summaries appear on cards when permitted; transaction history, live/test totals and pagination are in an expandable panel. Templates are a compact Admin-only editor. New contact, CSV, archived records and the Team/Slack shortcut are secondary links at the bottom. Existing record details, staff notes, sharing, version checks and archive/delete confirmations remain.

New verified gifts enter New, reuse normalized-email matches, preserve the current active stage/owner and reopen archived matches in New. Draft selection uses the latest gift/inquiry context, with an explicit template selection taking precedence; existing customized donation wording is preserved. No automatic customer send is added.

Migration 202612020001_donation_leads permits NULL contacts.email only to represent an unidentified payment donor without fake details. The existing unique/lowercase check still applies to present emails. Historical unlinked gifts are matched by normalized primary email or linked to distinct unidentified leads. Contact IDs and donation contact_id retain the existing relationship; no new table is introduced. Manual create/edit email validation is unchanged. Staff-user emails remain required. See ADMIN-NAVIGATION.md for the migration/recovery limits.

## Nonprofit relationship detail — December 3

The detail page uses one relationship summary (owner/stage/contact details), compact contact actions and a chronological timeline of original inquiries, staff response records, private notes and permitted giving history. Responses are explicitly logged after sending/calling; opening a mail/text draft is not a send receipt. Repeat follow-ups each get a record; historical answered inquiries are backfilled once with unknown channel. Role and per-contact scope checks remain enforced. Collaborator/related-person records and endpoints remain for compatibility, but their boxes and per-lead draft preferences are removed from this screen. The original inquiry and consent evidence remain read-only.

Fictional demo relationships/reports/gifts are explicitly labeled. Demo projects are inactive, public result/photo/story projections exclude demo reports even after review, and notification/automatic-message queues reject demo contacts. No real payment or consent is fabricated.
