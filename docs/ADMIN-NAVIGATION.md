# Compact admin work pages

Nick clarified on December 2, 2026 that consolidation means fewer work surfaces, not a second row of page tabs. Public content and the installable field app are unchanged. Business pitches stays separate by his explicit choice.

| Main page | Work on this page | Existing permissions |
|---|---|---|
| Overview | Scoped totals and shortcuts | Signed-in staff |
| Donor & Partners | Pipeline/list switch beside search/type/status/pillar/owner, donor/repeat filters, giving summaries, collapsed transaction history, compact editable message templates | CRM records still require crm.view and record scope; directory/gifts retain donors.view/donations.view; templates and CSV remain Admin-only |
| Review | One paginated table of field entries and sync conflicts, with status/search filters | field.view and field.conflicts are enforced independently; review/resolve actions retain their existing guards |
| Field app | Separate installable offline capture/sync | Existing field.view/field.submit checks |
| Business pitches | Existing pitch workflow | pitches.view/pitches.edit |
| Site content | One table with Pages/Photos/Businesses/Stories selector | content.view; existing edit/publish/consent rules |
| Team | Compact staff cards in role columns, invitation dialog, outstanding invitations and expandable role editors; plain Slack joining links | Staff/invitations/roles remain Admin-only; crm.contact staff see only Slack guidance, never the staff directory or role controls |
| Guide & settings | How the system works, connection/draft defaults, Slack troubleshooting, handoff and audit | Existing roadmap.view; private configuration, delivery attempts, audit and handoff controls remain Admin-only |

Empty navigation destinations are hidden. Combining a page never grants record/action access. A role without crm.view still cannot bypass the existing CRM record-scope guard through directory or donation panels. Admin remains immutable. No role, personal exception, owner, collaborator or staff status is reassigned by this release.

New contact, CSV, archived records and the small Team/Slack shortcut live at the bottom of Donor & Partners. Board/list changes retain the entered filters. Transaction history has its own pagination and retains live/test distinctions and totals; live-only giving is shown on cards. Message templates remain editable, version-checked drafts, not automatic customer delivery. Connection settings are only in Guide & settings.

Legacy index URLs render the same consolidated surface behind their original access guards, so old bookmarks and staff links keep working without restoring separate subpages. Detail/edit/confirmation URLs remain for individual records and reviewed mutations. Native dialogs support Escape/focus behavior; invitation errors reopen the dialog without exposing credentials. Role changes and staff access changes still require their existing confirmation steps.

## Donation leads and migration

Migration 202612020001_donation_leads makes contacts.email nullable for verified payment events that omit an email, and links any historical unlinked donations to leads. Present primary emails remain normalized and unique. No fake email is invented and unidentified people are not guessed to match one another. Manual contact forms still ask for a valid primary email; add verified details before attempting an email draft. The migration does not change existing staff access, contact owners, existing pipeline stages or inquiry/consent history.

New confirmed gifts create New donor leads and choose the existing editable donation thank-you template. Repeat gifts match normalized primary email, preserve owner/history and active pipeline stage, and reopen archived leads in New. Gift recording remains idempotent by Stripe session ID. Historical matched records retain their current stage. An unidentified gift gets its own linked lead; anonymous repeat identity cannot be inferred reliably. The nullable change's down migration deliberately fails if unidentified donors remain, rather than deleting them.

## Verification and demo

Use a dedicated _test database. Focused checks cover shared-page permission boundaries, direct URL denials, giving/record scope, donor matching and reopening, missing-email leads, migration/schema preservation, templates and publishing. The compact browser walkthrough covers desktop Chromium and iPhone WebKit, the view radio controls, single content table, invitation dialog, grouped cards and Field worker role preview. Physical-phone acceptance is separate.

Demo: Donor & Partners → List/Board beside the filters → expand Donation history or Message templates. Review → choose Pending/Approved/Rejected/Sync conflicts without leaving the work surface. Site content → change Content type. Team → Invite staff → Escape; expand a role at the bottom. Guide & settings → connection defaults / Slack troubleshooting / handoff. No real account, donor or payment is used for automated tests.

## December 2 simplification

Public pages and the admin workspace now render the same permission-filtered staff link partial. Overview keeps its scoped attention/recent cards, removing live conditions and the duplicate bottom navigation cards. Review has a compact summary and status links; individual reports retain the map and private stored coordinates without a numeric coordinate readout. No permissions, records or data collection fields change.
