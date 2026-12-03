# CRM drafts, Slack alerts and staff review maps

Nick's December 1 decisions: use a **separate SRCA-owned Slack workspace**, notify on arrival with editable triggers, and open **staff-reviewed email/text drafts** rather than sending customer messages from the server. Templates are editable per lead type. No email/SMS sending provider or paid subscription is required for draft buttons.

## Customer contact

CRM board cards show email, phone and assigned staff. Clicking the card body opens the lead; email links, stage controls, text selection and drag/drop remain separate. The title link is the keyboard/no-JavaScript navigation path.

Admin/editor can open a lead, choose a message type, edit the draft and select **Open email draft** or **Open text draft**. This launches the device's configured app; staff review the sender/recipient and press Send there. Desktop texting requires a configured handler. The website cannot confirm sending, so it does not mark an inquiry answered merely for opening a draft. Staff use the existing response-recording control after actually replying.

Drafts default to the lead type and include its assigned staff member's name, or “The SRCA team” when unassigned. The seven templates cover donor, funder, university, business, volunteer, other and donation thanks. Admins edit shared templates/signature at `/admin/communications` (**Messages & alerts**). Placeholders: `{name}`, `{organization}`, `{owner_name}`, `{signature}`, `{lead_type}`. Replacement is one pass so contact text cannot inject further substitutions. Subject newlines are removed; addresses and message contents are URI-encoded.

Separate global and per-lead switches enable email/text draft preparation. These switches do **not** enable automatic customer delivery. Draft edits in the lead page are temporary until opened/copied into the staff app; saving a global template persists it for future drafts. Archived leads and viewers cannot change these preferences or use the draft composer. The draft composer collects no mailbox or phone credentials. Optional organization sender credentials are managed separately by Admin. Recommend an organization-owned SRCA mailbox/number and appropriate delegated access for eventual handoff; the actual sending account is selected in the mail/text app.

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

The normal Node server drains the outbox about every 15 seconds. Workers lock one row with `SKIP LOCKED`; the external call occurs after the lead/donation transaction has committed. Provider failures cannot undo intake. Delivery is **at least once**: a process failure after Slack accepts but before the database commits may repeat an alert; the event reference helps identify duplicates. Turning off Slack stops future capture/draining; pending attempts are retained. Disabled event kinds do not block enabled kinds. An already in-flight request may finish. Slack delivery never transmits a customer reply. Optional customer automation is a separate, disabled-by-default subsystem described below.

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


## Optional automatic customer replies (Resend / Twilio)

Nick selected Resend email and Twilio SMS for new inquiry acknowledgments and confirmed live-donation thank-yous on December 2. Donor & Partners → Automatic messages holds organization defaults and Admin-only provider setup. Other staff need crm.contact to see setup status, and existing owned/shared edit scope to pause channels or record SMS consent on a particular lead. No existing role/permission/assignment changes. Manual drafts remain available.

Everything starts off. Set an SRCA-owned verified Resend sender domain, sending key, reply-to and a daily email cap (default 100). For texts, set an SRCA Twilio Account SID/Auth Token and Messaging Service SID, configure a sender, permitted countries and Advanced Opt-Out. Set the incoming-message webhook to the full HTTPS website URL ending /messages/twilio/inbound. Status callbacks ending /messages/twilio/status are attached to outbound texts automatically. Provider billing, sender/country registration, domain DNS and actual account approval must be completed by the owner. Credentials saved does not mean provider-verified access. No live test message is sent by saving settings.

Global on/off and event selectors apply to future events only. No historical backfill is performed. Turning a channel/event off, or pausing a lead, cancels its pending attempts; an already in-flight request can finish. Queued acknowledgments expire after 23 hours. Test-mode Stripe donations never send real messages. The existing Stripe recording workflow currently records Checkout completion (including the initial monthly checkout), not a new acknowledgment for every future invoice renewal.

Templates reuse the editable lead-type message templates and the donation template; first-attempt payloads are frozen, encrypted and retained for consistent retries. Only the reply, recipient and configured sender go to the provider: raw inquiry text, CRM notes, field data, photos and credentials are excluded. Sender identity comes from submitted inquiry/donation snapshots, not later profile edits. Organization sender accounts are used; assigning an employee does not send through that employee’s personal mailbox/phone. Automatic replies do not clear the five-business-day staff-response flag.

SMS requires explicit public-form consent or an authorized staff attestation for the saved +country-code number. Consent is tied to that number; it is not transferred to a new phone. Twilio-signed STOP messages suppress the phone across leads; START from the same number can resume an existing consent. Webhooks validate the full canonical URL, Account SID and HMAC, bypass only browser-session CSRF, and deduplicate incoming Message SIDs transactionally so an old START cannot be replayed. The public SMS checkbox is optional, separate from newsletter and general inquiry consent.

A separate transactional outbox captures future events, deduplicated by event/entity/channel. The worker reserves one request under a shared PostgreSQL advisory lock and enforces UTC daily message-count caps (not dollar caps). Resend retries use a frozen payload and the same idempotency key within its 24-hour window, with bounded attempts. SMS timeouts/crashes become **unknown** and are never blindly resent; reconcile them in Twilio first. Provider-accepted is not confirmed delivery. Twilio delivery callbacks can update SMS to delivered/failed; email inbox delivery/bounce acceptance remains with Resend. Staff see sanitized attempt history on permitted leads; audits exclude recipients, reply bodies and secrets.

Secrets and frozen payloads use AES-GCM with a purpose-derived key from the existing encryption root. Do not rotate that root casually. No new npm service SDK or AWS IAM grant is required. Migration 202612030003 adds the unassigned Manager preset, contact/inquiry consent/preferences, settings, outbox, suppression hashes and callback receipts. Customer outbox rows cascade with confirmed CRM deletion; historical sender/consent records remain read-only. SQL export and generated ERD are updated.

References: [Resend sending](https://resend.com/docs/api-reference/emails/send-email), [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys), [Twilio messages](https://www.twilio.com/docs/messaging/api/message-resource), [Twilio request validation](https://www.twilio.com/docs/usage/security), [Twilio Advanced Opt-Out](https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out).


### Integrated staff email notices

Optional assigned-staff new-inquiry and assignment notices now appear under Donor & Partners → Automatic messages, using the existing Resend sender and encrypted/deduplicated customer outbox. Both switches default off; no SES grant is needed. Self-assignment sends no notice. A reassigned, disabled or unauthorized staff recipient is skipped. Notices contain a generic event and sign-in link, with no lead name, address or private message. Customer acknowledgments remain the existing type-specific templates; there is no second acknowledgment worker. The AI reply result also supports explicit reviewed approval and opens the edited draft in the staff member's email app; approval is not proof it was sent.
