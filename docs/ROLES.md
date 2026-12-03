# Roles, lead sharing and donor relationships

Nick approved these defaults on December 1, 2026, including the restriction that only people permitted to contact leads receive Slack joining/channel guidance. One Express/PostgreSQL application and the existing password/MFA, CSRF and audit controls remain in use. Website accounts remain separate from AWS, GitHub and Slack accounts.

## Four main choices

The December 2 layout promotes Admin, Manager, Relationship staff and Field worker. Manager is a new, initially unassigned preset with daily-operation permissions across CRM, field review/submission, pitches and content editing/publication. Its edit-mode access includes the already-authorized ability to approve AI code changes and deployments. Admin-only account/role management, configuration, CSV and permanent deletion remain Admin-only. Existing role definitions, role assignments, personal exceptions, account versions/status and invitations are never rewritten by this migration.

All other existing presets and custom roles remain available inside the collapsed **Custom & existing roles** section and the secondary role dropdown group. Existing staff keep their existing role and access. New invitations require an explicit role selection; no one is automatically moved to Manager.

## Existing roles retained

| Role | Defaults |
|---|---|
| Admin | Every ability, permanently protected; cannot edit/delete this role or override its permissions |
| Editor (existing) | Existing broad staff access, including all CRM records; editable by an admin |
| Viewer | Content/history and team roadmap; other pages require explicit grants |
| CRM manager | All CRM leads, creation/editing/contact, archive/restore, ownership/sharing, donor directory and gifts |
| Relationship staff | Assigned/shared leads; create a self-owned lead, edit, notes, stage changes, drafts and permitted giving history |
| Field worker | Submit field entries and view their own entries/photos |
| Field reviewer | View all field entries/photos, review, consent withdrawal and sync conflicts |
| Content editor | Read and edit drafts/story consent; publishing is a separate grant |

Only admins manage roles, people, invitations, connection settings, audit, exports and permanent deletion. Every admin retains these abilities regardless of stored permission JSON. Existing self-change and last-active-admin guards remain. Role updates require confirmation of affected staff and reject stale versions. Only Admin is immutable; other presets can be edited and new reusable roles created. Existing Editor accounts retain broad access; administrators should explicitly choose narrower roles for staff who need them.

`/admin/roles` lists permissions and provides **Preview as role**. This is an authenticated admin's read-only session preview, not a login bypass or another user's session. It uses the admin's own staff identity for assigned/owned records; it does not impersonate another staff member. Every mutation except exiting preview and signing out is blocked, including field APIs. Exit restores the actual admin UI. Admin remains the account's stored role throughout.

Manage staff offers either role defaults or an exact **one-person permission exception**. The latter persists until an admin changes/removes it; it is not a temporary one-use credential. It does not modify the shared role. Admin ignores personal exceptions. Role/status/exception changes invalidate sessions. The effective role and permissions are loaded on every request; role changes also invalidate every account using that role, including accounts with an exception (whose explicit permissions remain in effect).

## Record access

CRM access requires `crm.view`. Unless `crm.all` is granted, SQL restricts records to the primary owner or a named collaborator. This scope applies to board/list searches, counts, load-more APIs, direct record/related-person links, notes, inquiry history, drafts, donor directory/history and donation lists/totals. An inaccessible contact returns 404. Knowing a UUID or changing a filter never grants access.

CRM managers/admins change the primary owner in Edit contact and manage collaborators from the lead page. Collaborators receive **view** or **edit** record access. A role still limits actions: edit sharing never grants a missing Edit/Contact/Archive permission. A view-only collaborator cannot edit/contact through the application, even if their role normally allows it. Primary ownership, all-leads permission or another surviving grant may still provide access after a collaborator is removed. New scoped staff-created leads are automatically self-owned; scoped staff cannot reassign through a crafted POST. New owners must be active and permitted to contact leads. Existing owners/history are preserved during migration.

CRM mutation services recheck current staff/permissions inside the transaction using the staff-access lock, then check record scope/version. Assignment and collaborator changes are audited without contact details or message contents. Record versions reject racing edits/shares; all pipeline and repeat-inquiry behavior remains intact.

Field workers see their own submitted entries and uploaded private media. Field review/consent/conflict grants imply viewing all field entries. Submission permission is distinct from review. Content draft preview requires Content view; a non-admin publisher still cannot publish their own revision. Navigation and overview counters match server permissions. Offline shell v6 understands submission permission rather than hard-coded role names; queued data is retained and server checks always govern sync. Offline copies may retain the last bootstrap until connected; open online then close/reopen to update, without clearing queued data.

## Donors & partners

`/admin/donors` is an **internal staff directory**, using existing contacts rather than duplicate accounts. It includes donor/funder contacts, Partner/Donor-stage records and contacts with recorded gifts. It supports search, repeat donors (at least two recorded live gifts), 50-record pagination, owner and latest-live-gift information. Open a permitted CRM record for notes, follow-up/drafts and giving history with currency and test-mode labels. Test payments do not count as repeat giving. A monthly checkout preference is not evidence of a recurring payment or subscription. No donor login portal or automatic customer message sending is added here.

## Lead-team Slack onboarding

Only `crm.contact` (or protected Admin) can open `/admin/team-chat` or see its navigation/onboarding guidance. There is a one-click **Open #srca-alerts** link. An admin can privately save a Slack workspace invitation URL in Messages & alerts; eligible staff then also see **Join SRCA Slack**. Without a saved invitation link the page tells them to request a private invite. The workspace invite must be an HTTPS `join.slack.com/t/.../shared_invite/...` link; it never appears in public pages or non-contact staff responses. Do not put invitation URLs in the repository, Notion or audit payloads. Replace expired links in the admin page.

Slack still requires its own sign-in and channel membership. This feature does not auto-invite people through Slack APIs, share website passwords, add Slack SSO, or revoke Slack membership on website-role changes. The posting-only webhook has no membership-management authority. Administrators must add/remove members in Slack, keep permanent SRCA ownership and a backup app collaborator, and choose channel visibility appropriate for the lead team. Do not make this channel a workspace-wide default if other workspace members should not receive lead-team access. Existing alerts contain no private contact details and the staff links enforce record access when opened.

## Migration, data dictionary and rollback

Back up shared data, apply pending migrations in order, then deploy. This feature adds `202612010007_staff_permissions.js` after the teammate's `202612010006_consent_privacy_integration.js`. Use the migration owner on AWS (`PGOPTIONS=-c role=srca_migrators`), verified TLS, and verify new-table ownership/runtime grants. Do not alter already-applied migrations. `db/schema.sql` is the generated create/populate export for an empty database.

| Data | Purpose |
|---|---|
| staff_roles | Text slug PK; name; JSON permission set; positive optimistic version; updater UUID and time; fixed Admin protected by a database trigger |
| staff_users.permission_override | Nullable JSON exact personal permission set; null inherits role |
| staff_users.role / staff_invitations.role | Foreign keys to staff_roles, replacing the fixed three-role check; existing values retained |
| contact_access | Composite contact/staff key; view/edit; granting staff and time; contact deletion cascades sharing |
| communication_settings.slack_join_url / slack_channel_url | Restricted onboarding destination, separate from the encrypted posting webhook |

Migrations preserve contacts, staff credentials/MFA, invitations, ownership, relationships and donation history. This is an authorization schema change: rolling back to the old application would restore its broad hard-coded role semantics and reject custom roles. Do **not** down-migrate or roll back to a pre-permissions build while custom/scoped roles are in use. Prefer a forward fix; if necessary restore the snapshot and matching application together under a deliberate recovery plan. No new cloud capacity, package, paid service or runtime IAM grant is needed.

Demo: Admin → Roles & access → preview Field worker → observe no CRM/Slack guidance → exit → create a relationship role → Manage staff → assign role or personal exception → CRM → owner/collaborators → compare view/edit scopes → Donors & partners → Messages & alerts → privately configure the Slack invite link. Use synthetic local `_test` fixtures for role checks, not real staff accounts.

Verification is recorded in the PR. Focused checks cover SQL-scoped reads/counts, direct URLs, share/write restrictions, permission changes/session revocation, protected Admin, CSRF, personal exceptions and preview write blocking. Physical-device and real-team acceptance remain separate.

## Deleting and restoring a role

Every non-Admin role has a Delete role option. Nothing is cleaned up automatically. Review all assigned staff, including disabled accounts, choose an active non-Admin replacement, and confirm using the role name. Personal exceptions remain; staff sessions are invalidated and outstanding invitation links are revoked. The review fingerprint rejects stale role, replacement or membership changes. Full Admin grants use the separate Manage staff review.

Deleted roles are hidden from assignments, invitations and previews. Restore makes the role selectable again, without moving staff back or reviving invitations. The role row is retained for historical references. Migration 202612010010_role_deletion adds deleted_at/deleted_by; Admin remains protected by the existing SQL trigger.
