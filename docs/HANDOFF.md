# SRCA organization handoff and access removal

Updated December 3, 2026 · INTEX team 3-06. This repository is the canonical technical handoff. Start at [HANDOFF-README.md](../HANDOFF-README.md). Admins have an in-app summary at /admin/handoff. Earlier external artifacts are historical references; use the versioned source and actual evidence.

## Completion criteria

SRCA can operate, pay for, recover, change and deploy everything using its own accounts and people, without a student's inbox, login, payment method or API key. Former student credentials no longer access the live organization. An account existing or a configuration being saved is not proof of acceptance.

This document does not itself authorize transfers, billing upgrades, payments, production restores, deletions or access removal. Coordinate those actions after SRCA approval; keep the current site available until the replacement is accepted.

## 1. Name the owners

Name a primary SRCA decision maker, backup owner and technical maintainer. Use organization-controlled email, individual MFA and an organization-owned password manager. An external maintainer's access must be an explicit SRCA decision.

Keep two permanent website Admins and backup operators/owners for the services. The temporary shared test account does not count. Maintain a private register: service URL, legal/account owner, billing owner, recovery owner, administrators, renewals, secret location and last verification. Secret values stay in the password manager/Secrets Manager.

## 2. Accounts to create, transfer or verify

| Service | Current project state | Organization action |
| --- | --- | --- |
| AWS | Course account 024505387065, Ohio; Beanstalk, private RDS, S3, secrets, logs and recovery infrastructure | Prefer a separate SRCA-owned account. Configure billing/budgets, root recovery/MFA, individual operators and scoped runtime/deployment roles. Migrate only SRCA resources; the course account has unrelated labs. |
| Domain/DNS | Course subdomain srca.3-06.is404.net | Register an SRCA-owned permanent domain; establish registrar/DNS billing, recovery, renewals and HTTPS. The school address is not a permanent organization asset. |
| GitHub | NickWhite0918/srca-intex-2026 and its repository App/Actions integration | SRCA-owned organization with two owners; transfer/migrate repository history; own the App; review collaborators, Actions plans/billing and exact AWS OIDC trust. |
| Website | Personal invited student/staff identities and configurable roles | Two permanent SRCA Admins with individual MFA, then named operational staff. Disable test/student accounts after acceptance. |
| Emergency recovery | Independent AWS-hosted MFA portal and scoped workflow | Organization hosting/identity pool and permanent operator enrollment; reconcile revocations/consent; pass isolated rehearsal before enabling live cutover. |
| Stripe | Jackson's sandbox, signed site webhook | Organization-controlled eligible business/payout owner, MFA, support/refund process, keys and webhook. Verify business-country/entity eligibility directly with Stripe. |
| Slack | Connected separate SRCA workspace, alert channel and incoming webhook | Transfer Primary Owner, appoint backup owner/App collaborators, update recovery/billing, rotate webhook/join links and remove students. |
| Resend email | Implemented outbox, staff notices and optional acknowledgments | Organization account/sending domain; verified sender, reply-to inbox, DNS authentication, delivery/bounce tests and limits/billing. |
| Twilio SMS, optional | Implemented but needs configuration | Organization account, approved number/sender, billing, applicable registration, consent/STOP behavior and callback signature verification. Leave off if unused. |
| Personal AI providers, optional | Editors' own OpenAI/Anthropic/Gemini API billing | Own permitted API accounts or an SRCA-approved provider policy. API billing is separate from chat subscriptions. Disconnect student sessions and set spending controls. |
| Project collaboration and files | Course Trello/FigJam, shared photos/docs and local exports | Agree permanent source/evidence locations, content rights and permitted retention. Remove access to organization-held operational records. |

Confirm current provider prices and actual organization usage. [COSTS.md](COSTS.md) contains assumptions, not a guaranteed bill. The course first-week spending cap is not approval of SRCA's ongoing budget.

## 3. Build the organization deployment

1. Record a reviewed source commit, migration list, current active database endpoint, application version, provider settings and rollback owner. Recovery may have changed the endpoint; do not assume the initial stack output is active.
2. Provision the new network, private RDS, private S3, Secrets Manager, scoped roles, Beanstalk, DNS/HTTPS and bounded log retention using [AWS.md](AWS.md). Replace source-account identifiers and course ARNs.
3. Verify database TLS, secure cookies, private networking, encryption, daily backups, deletion protection, monitoring and budgets. The runtime must not receive the database-owner credential.
4. Install the chosen source/migrations. Do not run integration tests, destructive seeds or the new-empty-database SQL export against an existing production database.
5. Rebuild the integrations below. Keep outbound messaging, real payments and live recovery off until verified.

## 4. Migrate data and preserve protected state

Agree a bounded final write freeze and data-loss window. Take a protected backup and keep an operator/rollback decision point.

Move PostgreSQL privately, including CRM/inquiries/responses, giving/recurring references, staff/roles, audit/publication history, field data/assets and consent withdrawals. Copy private S3 photos with metadata and encryption access. Compare counts and representative private/approved-media access.

Preserve revocations, disabled/archived users and withdrawn consent through the final write boundary. Do not restore old access or republish withdrawn photos from a stale backup. Stop recovery before cutover if protected state cannot be verified.

Keep password hashes; do not ask for people's passwords. Revoke old browser sessions and remembered devices so people sign in afresh. Permanent operators enroll their own emergency identities.

**Do not blindly replace MFA_ENCRYPTION_KEY.** It encrypts existing MFA and provider settings. Re-encrypt affected data with old/new keys through a controlled procedure, or plan credential/MFA re-enrollment. Verify the target before retiring old decryption capability. Rotate runtime/owner DB passwords, session secret and provider/App credentials; copying a student-known secret to a new store does not revoke it.

Transfer private data only to SRCA-approved destinations, never a public dump, Git, model prompt, chat, Notion or unprotected screenshot.

## 5. Reconnect services

### Repository App, deployments and AWS recovery trust

Transfer the repository and review its visibility, collaborators, branch rules, Actions settings and plans. Transfer or replace the GitHub App registration separately; repository transfer does not prove App ownership or old private keys are removed.

Install the organization App only on the intended repository. Create a new private signing key, store it in the new Secrets Manager, update App/installation IDs and secret injection, then revoke old keys/installations/tokens/deploy keys.

Update Actions variables and exact AWS OIDC owner/repository/branch subjects and resource ARNs. This project uses immutable GitHub owner/repository IDs in its verified subject; a name-only replacement is insufficient. Use OIDC rather than student AWS keys. Demonstrate an approved reversible release with SRCA credentials alone. See [SITE-CHANGES.md](SITE-CHANGES.md).

### Stripe

Choose the legal payout owner and verify eligibility with Stripe. Configure SRCA keys and a new signing secret/webhook for the permanent HTTPS address, including checkout and recurring-gift events in [DONATIONS.md](DONATIONS.md). Jackson's sandbox is not a permanent payment account.

Approve refund, allocation, monthly cancellation and donor-support wording. Current monthly cancellation is by contacting staff, who act in Stripe. Verify sandbox checkout/webhooks first. A real payment/refund requires separate owner approval.

### Resend and Twilio

Use organization billing and sender identities. Complete domain verification and SPF/DKIM/DMARC on the permanent DNS. The course DNS portal's limitations do not establish completed email authentication. Confirm the reply-to inbox is monitored.

The app supports Resend email, Twilio SMS, event switches and per-lead pauses. Invitations/reset links can be emailed when connected, with mail-draft/private-link fallback. Keep automatic acknowledgments and donation thank-yous off until templates, consent, recipients, delivery and opt-outs are accepted. Test callbacks/signatures on the new domain. See [COMMUNICATIONS.md](COMMUNICATIONS.md).

### Slack

Transfer Primary Owner to SRCA; add backup ownership/App collaborators. Rotate the webhook and private join link under **Settings → Connections & defaults**, then verify an approved staff alert. Team join guidance stays limited to people allowed to contact leads. Removing website access does not remove Slack membership.

### Independent emergency access

Recreate the portal, identity pool, workflow roles and App integration in the new account. Update function URLs and Beanstalk/GitHub settings. Permanent Admin operators enroll separate passwords/MFA privately. Shared test access is not a permanent recovery identity.

Keep live recovery disabled until an actual isolated restore, verification, write pause, switch, reopening/failure checks and cleanup pass within an approved budget. The course attempt was blocked by the Free-plan RDS instance limit; it is not completed evidence or permission for a paid upgrade. Retain the original DB for reconciliation after any real recovery. See [DATABASE-RECOVERY.md](DATABASE-RECOVERY.md).

## 6. Organization acceptance, without a student

Record the operator/date, target environment, source version and actual evidence:

- [ ] Two permanent SRCA Admins sign in with individual MFA; temporary testing is excluded.
- [ ] An Admin invites a colleague, tests a disposable role, disables access and verifies denial.
- [ ] Staff handle a synthetic inquiry/lead, log a response and confirm record scoping.
- [ ] Staff draft, review, publish and restore wording using their own accounts.
- [ ] Real iPhone/Android offline recording/photo sync completes without duplicates; staff understand unsynced storage.
- [ ] Field approval/rejection, approved public results and consent withdrawal work.
- [ ] Intended email/SMS/Slack and payment sandbox events reach approved test destinations. Saved configuration is distinguished from actual delivery.
- [ ] Operators locate PostgreSQL data and private S3 media, take a backup and perform an isolated restore.
- [ ] Permanent operators use independent emergency access during a database outage; revocation/consent protection survives recovery.
- [ ] The maintainer deploys, checks health and demonstrates an understood rollback path without student credentials.
- [ ] Billing, budgets, monitoring, renewals, incident/support contacts and maintenance ownership are recorded.
- [ ] SRCA approves content, prices, policies, consent practices and source/photo ownership; examples are identified.

## 7. Cutover and revoke former access

After written acceptance, execute the agreed freeze/final copy and DNS change. Verify the new DB, media, webhooks and application before reopening writes. Do not automatically roll back once the replacement may have accepted writes; reconcile deliberately.

| Access | Removal and verification |
| --- | --- |
| Website/student/shared test access | Disable accounts, pending invites/reset links and exceptions; revoke sessions/devices and rotate session secret. Review new access created during shared testing. Keep historical attribution. |
| Emergency portal | Revoke student/shared-test identities and enrollment links separately; website disabling alone is insufficient. |
| AWS | Remove student/cross-account trust, including Tanner/Jackson, IAM keys, external identities and recovery contacts. Revoke supported STS/SSM sessions. Review all project roles/CloudTrail, not only the named roles. Verify old assumptions/keys fail. |
| PostgreSQL/S3/backups | Disable student DB logins/memberships, rotate known DB credentials, close tunnels and remove old sharing/KMS/bucket grants. Retain protected organization backups and check both SQL and AWS access. |
| GitHub/App | Remove student organization members/collaborators, old keys/tokens/installations and obsolete Actions/recovery trust. Verify the organization release still works and old integration access fails. |
| Slack | Transfer ownership first, rotate links/webhooks, remove student members/App collaborators and test denial. |
| Stripe/Resend/Twilio/AI | Transfer or recreate ownership; rotate known keys/webhook secrets, remove members and recovery emails/payment methods; disconnect student sessions. Verify organization delivery/billing. |
| Registrar/DNS | Remove student users, billing/recovery details after SRCA proves HTTPS, DNS updates and renewal control. |
| Files/local copies | Disconnect operational sharing and obtain deletion/retention attestations under agreed organization/school rules. Live revocation cannot erase source clones/downloads remotely. |

Do not delete historical authorship just to revoke access. Confirmed permanent staff removal and customer-data retention remain separate decisions. Do not delete consent evidence, customer history or backups as a shortcut.

After the agreed retention/rollback window, obtain separate approval to remove only the old SRCA course Beanstalk/RDS/S3/secrets/recovery resources and DNS record. Check exact resource identifiers and leave unrelated labs alone. Old snapshots/resources may still accrue charges until removed.

## 8. Sign-off and ongoing ownership

Record the accepting primary/backup/maintainer, permanent URL, source commit/migrations, private account-register location, data/backup locations, restore/deployment/provider/device evidence, unresolved limitations, incident contact, renewal schedule and date every former-access check failed.

SRCA then owns departures, security/dependency updates, backups/restore rehearsals, outboxes, billing, privacy requests, domains and providers. Any later student support needs separately approved named, time-bounded access; do not retain standing access “just in case.”

## Official references

- [GitHub repository transfer](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)
- [GitHub App ownership transfer](https://docs.github.com/en/apps/maintaining-github-apps/transferring-ownership-of-a-github-app)
- [Slack ownership transfer](https://slack.com/help/articles/204401633-Transfer-ownership-of-a-workspace-or-org)
- [AWS account ownership](https://repost.aws/knowledge-center/transfer-aws-account): applies to an entire account; do not transfer the shared course account wholesale.
- [Stripe business-location availability](https://stripe.com/global)

Recheck provider procedures when executing. Never include secret values in this guide or its evidence.
