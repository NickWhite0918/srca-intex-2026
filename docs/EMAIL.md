# Inquiry acknowledgements and staff email notices

Trello: "Send inquiry auto-replies and staff notifications."

**Acceptance:**
- Acknowledge each inquiry to the person who sent it.
- Notify the assigned staff member.
- Log delivery and failures, with safe retry.
- Never send AI-written text automatically.

Code: `src/email-outbox.js`, `src/mailer.js`, `src/routes/email.js`, migration `202612030002_inquiry_email.js`.

## What happens
- **When an inquiry is saved**, in the same database transaction:
  - An **acknowledgement** is queued for the person, if they gave an email. It includes their reference number, such as `SRCA-1A2B3C4D`, and uses the admin-editable wording.
  - If the lead already has an assigned staff member, a **staff notice** is queued for them.
- **When a lead is assigned to someone**, a staff notice is queued for the new owner. Assigning a lead to yourself sends nothing.
- **What staff notices contain:** only the lead type and a sign-in link to the lead. Never the person's name, contact details or message. This is the same rule as the Slack alerts.
- **Delivery:** a background worker sends queued emails about every 15 seconds.
  - A temporary failure retries with growing delays, up to 5 attempts. A rejection such as an unverified address fails straight away.
  - Admins see every email in a **delivery log**, with partly hidden addresses for the public, and can **retry** failed ones.
  - After a successful send, the stored message text is deleted.
  - Delivery is at least once: a crash at the wrong moment could repeat an email.
- **When email is off:** the inquiry is still saved, staff still see it on the Overview and in Slack, and the log records "Not sent". The message text isn't stored.
- **Thank-you page:** it says "we've also emailed you a confirmation" only when acknowledgements are actually on.
- **AI reply drafts are never sent by the server.** On the contact page, a staff member must tick "I reviewed and edited this draft" and click **Approve and open in my email**. That records an audit event (`reply_ai.approved`) and opens their own email app with the reviewed text. They send it themselves.

## Settings (admin)
Open **Guide & settings → Email acknowledgements and staff notices** (`/admin/communications/email`). There you can:
- Turn sending on or off.
- Turn acknowledgements and staff notices on or off separately.
- Set a **reply-to** address, which should be a monitored SRCA inbox.
- Edit the acknowledgement subject and message, using the placeholders `{name}`, `{reference}` (required), `{team}` and `{signature}`.
- Send yourself a test email.

"Send email" can't be turned on until the server has a verified sender, as set up below.

## Server setup: Amazon SES (one time, account owner)
Email uses **Amazon SES** in the project's AWS account (us-east-2). No new service account or app password is needed.

1. **Verify the sending domain.**
   - In SES, go to **Identities → Create identity → Domain** and enter `srca.3-06.is404.net`, with **Easy DKIM (RSA 2048)**.
   - SES shows **3 CNAME records**. Add them in the course DNS portal, which supports CNAME.
   - Wait for the identity to show **Verified**.
   - SPF and DMARC need TXT records, which the portal can't add yet (Tanner's SPF/DKIM card). DKIM signing on the From domain still authenticates the mail. Record this as the remaining limitation.
2. **Leave the SES sandbox.**
   - New SES accounts can only send to addresses verified in SES. Use **Account dashboard → Request production access**: transactional acknowledgements to people who submitted a form, low volume.
   - Until that's approved, verify the team's test addresses as identities to test with.
3. **Let the app send.** Add to the `srca-eb-app` role:
   ```json
   { "Sid": "SendInquiryEmail", "Effect": "Allow", "Action": "ses:SendEmail",
     "Resource": "arn:aws:ses:us-east-2:024505387065:identity/*",
     "Condition": { "StringEquals": { "ses:FromAddress": "hello@srca.3-06.is404.net" } } }
   ```
4. **Configure the environment.** Add these plain Beanstalk environment properties. They aren't secrets.
   - `EMAIL_PROVIDER=ses`
   - `EMAIL_FROM=hello@srca.3-06.is404.net`
5. **Turn it on.** After the deploy, an admin opens the email page, sets the reply-to inbox, turns sending on, and sends a test.

**Cost:** SES charges about $0.10 per 1,000 emails, with no monthly fee. Check current SES pricing. SRCA's volume is a few emails per inquiry.

**Handoff:** SRCA verifies its own domain in its own AWS account, updates `EMAIL_FROM`, and moves the reply-to to its own inbox.

## Data
| Table | Purpose |
|---|---|
| `email_settings` | Singleton (id 1). On/off switches, reply-to, acknowledgement wording, version, updater. |
| `email_outbox` | One row per email: unique event key, kind (`acknowledgement`, `staff_inquiry`, `staff_assignment`, `test`), lead and staff links, recipient, subject, body (cleared after sending), status (`pending`, `sent`, `failed`, `skipped`), attempts, next attempt time, SES message id, last error, created and sent times. |
