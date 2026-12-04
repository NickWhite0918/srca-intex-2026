# Staff invitations and access

Only an authenticated **admin** can open `/admin/staff` (Manage staff in the staff navigation). Website roles are separate from AWS or GitHub access.

1. Enter a teammate's name and email, then choose one of the four main roles or an existing/custom role. There is no preselected role. Create an invitation link.
2. Copy the private link and send it directly to that person. With a connected, verified Resend sender, invitation notices can be emailed; otherwise open the prepared email draft or share the private link yourself. The link appears only in this response; replacing it creates a new one and invalidates the previous link.
3. The recipient opens the link while signed out (or in a private window), chooses and confirms a 12–200-character password, then enrolls their own authenticator. An existing authenticated admin cannot accept an invitation for someone else.
4. For normal staff, the authenticator's six-digit code must verify before access is granted. Abandoned MFA enrollment can be resumed by signing in with the new password.

Links expire after **48 hours**, are single use, and can be revoked or replaced by an admin. Only a SHA-256 digest of a 256-bit random token is stored. Tokens travel in the URL fragment, then a CSRF-protected POST body; the browser removes the fragment immediately. They never belong in logs, screenshots, tickets, GitHub or Notion. Treat the link like a temporary password. Without JavaScript, paste the code after `#` into the invitation code form.

## Roles and account status

- Viewer reads staff records/reports; existing viewer restrictions remain enforced by the shared server guards.
- Editor can also work on CRM records, field submissions and reviews. Staff administration remains admin-only.
- Admin can also manage staff, export CSV and use guarded CRM deletion. Grant this only when needed.

Role/status changes show a confirmation page and require its checkbox. Stale account versions fail with 409. Changes invalidate password-pending, MFA-pending and authenticated sessions. Every request loads the current role and status. Another admin must change your own role/status, and at least one permanent active Admin must remain; temporary test access does not count. Staff mutations serialize access changes and recheck the acting administrator inside their transaction.

In **Team → Manage account → Delete account**, an admin can remove another account from the roster after reviewing and confirming the action. The account stops signing in, its existing sessions become invalid, and unused password reset links are revoked. The database retains the staff row, email, ownership and history so reports, consent and audit trails keep their attribution. The email stays reserved. **Deleted accounts → Restore account** brings the account back as disabled. Review its role and MFA before enabling access. Restoration does not revive old sessions or reset links.

Migration `202612030002_staff_account_deletion` adds the optional `staff_users.deleted_at` timestamp and enforces that deleted accounts are inactive. The audit records are `staff.account_deleted` and `staff.account_restored`.

Admins never choose or view recipients' passwords or MFA keys. Existing accounts, including disabled ones, cannot be replaced by an invitation. Re-enable them through Manage staff. Password recovery and lost-authenticator recovery are not included in this feature; use a verified operator process rather than sharing credentials or adding an authentication bypass. The interactive `npm run staff:create` remains available for initial provisioning.

## Incremental migration and data dictionary

Back up shared data, then run `npm run db:migrate` as the migration owner. Apply only new migration `202612010002_staff_invitations.js` after the current history. On AWS select `PGOPTIONS='-c role=srca_migrators'`, keep verified TLS and close the deployment tunnel afterward. Deploy the application after the additive migration. Existing staff, passwords, encrypted MFA and work are retained. Existing version-1 sessions remain compatible until their account access changes. Do not run the destructive down migration during an application rollback.

| Table / columns | Meaning |
|---|---|
| staff_users.version | Positive optimistic version for role/status edits; default 1 |
| staff_users.auth_version | Positive session epoch; changes on role/status mutation; default 1 |
| staff_invitations.id | UUID invitation identifier |
| email, display_name, role | Normalized recipient email, name and role bound by the administrator |
| token_hash | Unique SHA-256 invitation digest; plaintext token is never persisted |
| created_by, created_at, expires_at | Inviting staff FK and UTC timestamps; 48-hour lifetime |
| accepted_by, accepted_at | New staff FK and acceptance time; accepted token cannot be reused |
| revoked_by, revoked_at | Revoking admin FK and timestamp; revoked token cannot be used |
| version | Optimistic invitation version for replacement/revocation |

The partial unique email index allows at most one unaccepted, unrevoked invitation per email; expired outstanding invitations can be replaced or revoked. Accepted/revoked records remain as history. Existing `staff_users.email` uniqueness prevents duplicate accounts. All IDs and state changes are audited without email, name, token, password or MFA material in audit payloads.

```mermaid
erDiagram
  STAFF_USERS ||--o{ STAFF_INVITATIONS : creates
  STAFF_USERS o|--o{ STAFF_INVITATIONS : accepts
  STAFF_USERS o|--o{ STAFF_INVITATIONS : revokes
```

`db/schema.sql` is generated from all migrations for a **new empty database**. Use incremental migrations for shared environments.

## Verification and demo

Use a dedicated `_test` database only. `npm run check`, `npm test` and `npm run test:staff-browser` cover synthetic invitation/acceptance, private MFA, authorization, CSRF, bad/duplicate input, expiry, revoke/replace/replay, concurrent acceptance, confirmation/version checks, concurrent administrator changes and session revocation. The browser script exercises desktop Chromium and iPhone WebKit emulation and audits the authenticated Manage staff page against the team's ≥90 accessibility target. Artifacts go to ignored `artifacts/staff-qa/`. This is not physical-phone or independent acceptance evidence.

Demo: admin → Manage staff → invite viewer → send the private link → recipient sets password and MFA → admin reviews/changes role → recipient signs in again → disable/restore. Do not use real teammates as automated test fixtures or publish invitation links as evidence.

Local verification on December 1, 2026: five staff integration groups passed; desktop Chromium and iPhone WebKit invitation/password/MFA/access flows passed; authenticated Manage staff Lighthouse accessibility scored **100**. These checks used synthetic local accounts, not production invitations.


## Custom roles and personal exceptions

The former fixed role list is superseded by [Roles & access](ROLES.md). Manage staff uses current reusable roles. Viewer now defaults to content/history and roadmap only; explicit grants add other pages. Editor preserves existing broad access. Admin is fixed and cannot be edited/restricted. A person can inherit their role or use a confirmed exact personal permission set; their lead ownership/sharing still applies. Roles & access provides a read-only preview. No live teammate account is created or reassigned automatically by this feature.

## Password recovery and consolidated navigation

Use Team & access → People for existing accounts, Invitations for private one-time invitation links, and Roles & access for permissions. Admins can expand Reset password on another active account and create a private 24-hour one-time link. A replacement revokes older links. The recipient chooses their own password; completion ends their existing sessions. The optional authenticator reset requires the recipient to enroll a new authenticator before signing in. Admins cannot reset their own account here; ask another administrator. Links are copied for private delivery, not emailed automatically. The login screen explains how to request recovery.

Migration `202612010013_staff_password_resets` adds `staff_password_resets`: UUID primary key; `staff_id`, `created_by` and nullable `revoked_by` reference staff users; unique token digest; authenticator-reset flag; creation/expiry/use/revocation timestamps. At most one unused, unrevoked link exists per staff member. Raw tokens appear once in the private result and never in the table, audit payload or URL query; browser fragments are exchanged through CSRF-protected forms. Existing staff passwords, MFA, roles and access remain unchanged until a person deliberately completes a reset.

## Compact Team workspace

Team now combines staff cards grouped in role columns, the Invite staff dialog, outstanding invitations and expandable role editors. Account management and password resets expand inside each compact card. Existing review/confirmation endpoints still govern every change; Admin cannot be reduced or deleted. Lead-contact staff can open Team for plain Slack joining/channel links but receive no staff-directory, invitation, role or recovery data. Handoff and connection configuration moved to Guide & settings, retaining Admin-only access. No account is invited or reassigned by this layout change.

## Forgot your password (self-service)

Staff reset their own password from **Forgot your password?** on the sign-in page (`/login/forgot`): they enter their staff email and a current code from the authenticator app they already enrolled, then choose a new password (12–200 characters, entered twice). Finishing signs them in and signs every other device out (`auth_version`), and clears any sign-in lockout. No admin and no email are involved.

- A wrong email, an account without an enrolled authenticator and a wrong or reused code all get the same message, so the page doesn't reveal which emails have accounts.
- Each code works once (the same `mfa_last_counter` replay check as sign-in). Wrong codes count toward the same lock as wrong passwords (15 minutes after 10 failures), and the page is rate-limited.
- The verified step lasts 10 minutes in the server session. Audit events: `staff.password_reset_verified`, `staff.password_reset_self`.
- **Lost the authenticator?** Self-service can't help (it needs the code). An admin creates a reset link with **Also reset their authenticator** as before.


### Remember a personal field phone

Password/MFA sign-in offers optional 30-day field-only access. Admin and other staff pages retain the normal short session. Forget this phone or Sign out revokes this device; the existing account authorization-version mechanism revokes devices after access/password recovery changes. See FIELD-APP.md. Existing recoverable staff deletion is preserved; no live staff credentials or permissions are rewritten by these migrations.

Current December 3 review changes, ownership rules, migration ordering and acceptance limits: [Selected review improvements](REVIEW-IMPROVEMENTS.md).

## Permanent removal after archive

Admin can permanently remove an already archived staff account after typing its email. This destroys the login profile, password/MFA, remembered phones and reset links, hides the account and prevents restoration. Existing work and audits keep an inert Former staff member attribution row for referential integrity; this is not deletion of the person's historical work. Owned leads become unassigned and versioned. It cannot target the acting Admin or an unarchived account. No existing accounts are automatically removed.

## Owner-authorized temporary live test account

The separately provisioned username test is a maximum seven-day full website Admin exception to MFA, explicitly requested by Nick. Normal staff accounts remain unchanged. Read [TEST-LOGIN.md](TEST-LOGIN.md) for its real-data access, expiry, private activation and disable controls. Do not use it as an organization owner. Read [HANDOFF.md](HANDOFF.md) before removing the school team's access.
