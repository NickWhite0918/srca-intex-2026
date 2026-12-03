# CRM drafts, Slack alerts and staff review maps

Nick's December 1 decisions: use a **separate SRCA-owned Slack workspace**, notify on arrival with editable triggers, and open **staff-reviewed email/text drafts** rather than sending customer messages from the server. Templates are editable per lead type. No email/SMS sending provider or paid subscription is required for draft buttons.

**December 3 update (product owner decision):** the server can now send two kinds of email through Amazon SES: an **acknowledgement** to each person who sends an inquiry, and a **notice to the assigned staff member**. Both stay off until SES is set up and an admin turns them on. Replies themselves, including AI drafts, are still written and sent by staff from their own email. See [EMAIL.md](EMAIL.md).

## Customer contact

CRM board cards show email, phone and assigned staff. Clicking the card body opens the lead; email links, stage controls, text selection and drag/drop remain separate. The title link is the keyboard/no-JavaScript navigation path.

Admin/editor can open a lead, choose a message type, edit the draft and select **Open email draft** or **Open text draft**. This launches the device's configured app; staff review the sender/recipient and press Send there. Desktop texting requires a configured handler. The website cannot confirm sending, so it does not mark an inquiry answered merely for opening a draft. Staff use the existing response-recording control after actually replying.

Drafts default to the lead type and include its assigned staff member's name, or “The SRCA team” when unassigned. The seven templates cover donor, funder, university, business, volunteer, other and donation thanks. Admins edit shared templates/signature at `/admin/communications` (**Messages & alerts**). Placeholders: `{name}`, `{organization}`, `{owner_name}`, `{signature}`, `{lead_type}`. Replacement is one pass so contact text cannot inject further substitutions. Subject newlines are removed; addresses and message contents are URI-encoded.

Separate global and per-lead switches enable email/text draft preparation. These switches do **not** enable automatic customer delivery. Draft edits in the lead page are temporary until opened/copied into the staff app; saving a global template persists it for future drafts. Archived leads and viewers cannot change these preferences or use the draft composer. No password, mailbox authorization or phone credentials are collected. Recommend an organization-owned SRCA mailbox/number and appropriate delegated access for eventual handoff; the actual sending account is selected in the mail/text app.

## Slack setup and handoff

The selected destination is a **new SRCA-owned workspace**, not Nick's course workspace. Workspace creation/ownership and the incoming webhook still require private configuration; do not claim live Slack delivery until verified in that channel.

1. SRCA's owner creates the workspace and a channel such as `#srca-alerts`. Add a second permanent workspace owner/admin. Invite team members to that channel to receive alerts.
2. In [Slack app management](https://api.slack.com/apps), create an SRCA app in that workspace. Enable Incoming Webhooks and install a webhook for the alert channel. Add the successor/backup administrator as an app collaborator. Slack may require an owner to approve installation.
3. A website admin opens **Messages & alerts**, enters workspace/channel labels and pastes the private webhook into the password field. Enable Slack alerts and select triggers. Never put the webhook in chat, source files, screenshots or tickets. Labels document the destination; Slack binds the actual destination to the webhook installation.
4. Default triggers are new lead/donor and recorded donation. Repeat inquiries and owner assignment/reassignment can also be enabled. Turning an event on affects new events; leads received while off are not backfilled. Notifications are captured transactionally from public inquiries, manual CRM creation, owner changes and newly recorded Stripe donations. Replayed donation webhooks do not create another arrival event.
5. Check the delivery status list and the target Slack channel when the next intended event occurs. Failed alerts retry automatically up to five attempts, then an admin can retry. Changing a channel means installing a replacement webhook and saving it here.
6. For handoff: give the successor their own website admin account, Slack workspace ownership/admin access and app collaborator access. Replace the webhook in the website, revoke its predecessor in Slack, verify delivery and remove outgoing staff from the channel/app/workspace as appropriate. Website, Slack and AWS permissions are separate.

Alerts contain event kind, lead type where applicable, a protected staff URL and event reference. They exclude names, email, phone, message text, donation amount and field GPS. Link/media unfurls are disabled. People following the link must still sign in with website credentials/MFA.

The webhook is AES-GCM encrypted in PostgreSQL using a purpose-derived key from the existing MFA encryption root held in AWS Secrets Manager. It is never returned to the browser or copied into audit payloads. This permits admin-managed connection replacement without distributing AWS access. Keep the encryption root during handoff; changing it requires a controlled migration of encrypted secrets (and existing MFA). URL validation restricts delivery to HTTPS `hooks.slack.com/services/...`; redirects are rejected and requests time out. Only authenticated admins with CSRF can manage settings/templates/retries. Settings/template versions reject concurrent stale saves.

The normal Node server drains the outbox about every 15 seconds. Workers lock one row with `SKIP LOCKED`; the external call occurs after the lead/donation transaction has committed. Provider failures cannot undo intake. Delivery is **at least once**: a process failure after Slack accepts but before the database commits may repeat an alert; the event reference helps identify duplicates. Turning off Slack stops future capture/draining; pending attempts are retained. Disabled event kinds do not block enabled kinds. An already in-flight request may finish. No customer message is automatically transmitted.

Official reference: [Slack incoming webhooks](https://api.slack.com/messaging/webhooks).

## Field app feedback and maps

The field form displays a live missing-field checklist beside Save, linked/inline errors and a persistent result. Local-save success is distinct from confirmation that the entry and every photo reached the server. Syncing a previous record cannot overwrite an error for a new invalid form. Field shell v5 uses versioned script/CSS assets and preserves IndexedDB queues. Open online, then close/reopen to receive an update; never clear storage while records are queued.

Staff field review embeds the recorded GPS point with [OpenStreetMap's supported iframe](https://wiki.openstreetmap.org/wiki/Export), retaining numeric coordinates and the Google Maps fallback. No API key is needed. The map is available only on authenticated review pages; the external provider receives the recorded point when the embedded map loads. Entries without GPS show the location note. CSP permits frames only from the existing site and OpenStreetMap; public maps still never expose raw field GPS.

## Migration and data dictionary

Apply **202612010005_communications.js** after the content/donation migrations. Back up shared data first, run as `srca_migrators` with verified RDS TLS, verify ownership/runtime grants, then deploy. The migration preserves existing contacts and initializes templates/settings with Slack **off**. Runtime credentials, capacity and IAM need no new grants for this feature. Application rollback keeps the additive schema; do not down-migrate shared history.

| Table / fields | Purpose |
|---|---|
| contacts.email_drafts_enabled, sms_drafts_enabled | Per-lead draft switches; default true; changes advance the existing contact version |
| communication_settings | Singleton id=1, version; encrypted webhook; nonsecret workspace/channel labels; Slack event switches; global draft switches; shared signature; updater/time |
| message_templates | Lead/purpose type PK; subject, email and SMS wording; optimistic version; updater/time |
| notification_outbox | UUID; unique event key; kind/entity/contact references; pending/sent/failed/skipped state; attempts/next retry; sent/created time and sanitized error |

The outbox contact reference becomes null if a lead is deleted. Deleted/archived leads' non-donation alerts are skipped. Donation notifications link to staff donation history. Outbox and audit payloads do not copy customer messages or contact details. `db/schema.sql` includes the complete create/populate SQL for a **new empty database**; existing databases use migrations.

Verification: three focused dedicated-test-database groups cover map/URL validation, private settings/CSRF/permissions/version conflicts, templates/draft preferences, transactional event deduplication, concurrent workers and failed Slack delivery. One iPhone WebKit UI walkthrough (stubbed local sync endpoint) covered missing-field feedback, offline save/details, reconnect and online success. JavaScript syntax and EJS compilation checked. No full suites, live Slack message, production customer contact, or physical-iPhone acceptance is claimed.
