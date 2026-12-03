# Privacy policy approval worksheet

Use this with SRCA’s authorized decision-maker before replacing the clearly labeled draft at `/privacy`. The team should write down the answers, have SRCA approve them, then update the public policy and this worksheet. Do not invent contact details, retention periods, or legal claims.

## Publishing checklist

The application records the notice version accepted with each inquiry and pitch, plus the version of each photo/story publication consent. Once SRCA approves this policy:

1. Replace the draft-only statements in `views/privacy.ejs` with the approved contact, retention, and request details.
2. Update the version identifiers in `src/privacy.js` to the approval date/version and review the exact form checkbox wording.
3. Keep existing version values unchanged: they are evidence of what a person saw when they consented.
4. Apply the migration and test the public policy, contact form, pitch form, and staff consent workflow in the deployed environment.

## 1. Organization and privacy contact

- Legal/registered name to display:
- Country/address to display, if SRCA wants one published:
- Staff role responsible for privacy requests:
- Public email or phone, if approved:
- If requests should use the website form, which staff role receives them and how are they routed?
- Who approves the final policy and when?

## 2. Retention schedule

For each record, agree a concrete period or an event that starts the deletion review. Also identify who performs and records deletion. Do not promise automatic deletion until it is implemented and verified.

| Record type | Current purpose | Approved retention period or review event | Deletion owner / evidence |
|---|---|---|---|
| Inquiries, contact details, CRM notes and related people | Respond and manage relationships | **SRCA decision needed** | **SRCA decision needed** |
| Business idea pitches | Review and follow up on proposals | **SRCA decision needed** | **SRCA decision needed** |
| Field results and private notes | Verify and report program work | **SRCA decision needed** | **SRCA decision needed** |
| Photos and stories | Document work and publish approved material | **SRCA decision needed** | **SRCA decision needed** |
| Consent names, guardian details and withdrawal history | Evidence and enforce publication permission | **SRCA decision needed** | **SRCA decision needed** |
| Audit, login and security records | Protect and investigate system access | **SRCA decision needed** | **SRCA decision needed** |
| Backups and unsynced device queues | Restore service and complete field sync | **SRCA decision needed** | **SRCA decision needed** |

Withdrawing consent already removes linked material from public display, but it does not currently erase the private story, photo, or consent evidence. Decide whether and when those private records should be purged.

## 3. Data collection and uses

Confirm that each form field is needed for its stated purpose. The current application collects public inquiries, business pitches, field results, private notes, GPS (or an unavailable-location reason), photos, and consent details. Newsletter opt-in is separate and optional. Unsynced field entries and photo files stay in the device browser until the server acknowledges them.

- Are all currently collected fields necessary?
- Should any field become optional or be removed?
- Are there additional purposes beyond response, program operations, review, and approved public reporting?
- Are there audiences or regions with additional privacy requirements SRCA wants considered?

## 4. Sharing and service providers

Confirm the list against the deployed environment before publishing it.

- Hosting currently uses AWS database and private object storage. Confirm the AWS region and exact services to name.
- Confirm whether email delivery, analytics, maps, AI, or any other outside provider receives personal information. The current forms and field records are not sent to AI services.
- Confirm who inside SRCA can see contact details, consent records, private notes, field GPS, photos, and stories.

## 5. Requests, consent, and publication

- Confirm the `/contact` form is an approved channel for privacy requests and identify who monitors it.
- Decide how SRCA verifies that a request is from the person or guardian concerned.
- Decide how staff handle access, correction, deletion, and consent-withdrawal requests, including a response timeframe if SRCA wants to promise one.
- Confirm the wording and process for consent to identifiable photos and stories, especially for children.
- Confirm what happens to private media and consent evidence after public display is removed.

## 6. Final review

- SRCA approver/name and role:
- Date approved:
- Approved retention schedule attached or recorded at:
- Privacy contact verified:
- Public policy reviewed against current deployed behavior:
- Follow-up implementation work required:

## 6. Terms of use, giving and cookies

`/terms` and `/cookies` are also drafts for SRCA approval, listed with `/privacy` under Accountability → Documents. They describe only what the site does today. SRCA needs to decide:

- **Refunds:** the refund policy for one-time and monthly gifts (the draft says none is set yet and mistaken gifts are reviewed on request).
- **Sponsored needs:** what happens to a gift for a need that is already fully funded or cannot go ahead.
- **Monthly gifts:** whether to add a self-service cancel link (Stripe customer portal). Today donors ask through the contact form.
- **Tax:** whether any wording about tax deductibility is appropriate for donors outside the Solomon Islands.
- **Cookies:** if analytics or any other cookie is ever added, update `/cookies` before it goes live. The test suite checks that only the documented `srca.sid` cookie is set.


## AI reply-summary integration

Draft notice version 2026-12-02-draft-3 describes optional staff AI tools and the chosen providers. Reply generation requires an editable staff-reviewed summary and explicit source-sharing consent. Known names/organizations, emails, phone numbers and coordinates are redacted; automatic redaction is incomplete and staff must remove other personal/beneficiary details. Original inquiries, CRM notes, giving history and field records are not automatically sent. This updates the earlier blanket statement about inquiries and still requires SRCA policy approval.

December 2 draft notice 2026-12-02-draft-4 describes optional Resend/Twilio transactional replies and separate SMS consent/STOP controls. New inquiry consent snapshots use this version; historical versions are unchanged. Client approval, retention and sender-account setup remain pending. Automation is disabled by default.
