# Field recording and remembered phones

The field app records an activity and its support counts together. Choose an activity; the sole matching real, active SRCA project is linked automatically. A project choice appears only when more than one matches. Relevant questions appear for education, household support, construction, training/employment, or a check-in. Business reports are a separate monthly snapshot.

| Activity | Data |
|---|---|
| Education | What happened, fees/supplies/mentoring, optional students supported and school term |
| Household support | What happened, food/essentials/other, optional people and households supported |
| Water/shelter work | What happened, in-progress/completed, optional newly completed units, people and households |
| Training/employment | What happened (include topic), optional participants and confirmed job starts |
| Check-in | Observations and optional next steps; never increases people-supported totals |
| Business report | Operating business, report date, reporting month, employees at month end, paid hours and revenue in SBD |

GPS and Photos start as compact expandable buttons beside each other; their expanded controls use the full form width. The optional private staff note is collapsed underneath, with a “Note added” indicator after entering text. Their details open when tapped or when validation identifies missing information. Captured GPS/location notes and selected-photo counts appear on the collapsed controls; saving closes all three sections for the next report.

All entries retain date, private GPS or a location explanation, optional private notes and photos/consent. Counts are service encounters, not unique beneficiaries. Household counts, units and job starts stay distinct; they are not silently added to public people totals. New activity entries count as one visit and their recorded encounters only after approval. Unknown optional counts stay null rather than being fabricated as zero. New schema and private event descriptions do not become public text or AI prompt content.

Business snapshots are ordered by reporting month, then report/review date. Employee counts and monthly revenue are snapshots, not cumulative totals. Legacy business reports have no inferred reporting month; their event month is the comparison fallback.

## Real projects

Examples and inactive records are excluded from new field selections and rejected by the submission service. The three exact starter UUID/slug pairs are marked as examples without deleting their history. Do not promote a proposed café/farm pilot to an operating business without SRCA confirmation.

An Admin can open **Review → Projects available to field staff** and add a real project/program or operating business with its focus area and locality. This is an Admin-only, CSRF-protected and audited action. No project is invented or created during deployment. Other existing page/action permissions are unchanged.

## Personal-phone access

On sign-in, optionally select **Remember field-app access on this personal phone for 30 days**. Password and MFA are required first. The server stores only a random token's SHA-256 hash, account ID, authorization version and fixed expiry; the browser receives an HttpOnly, SameSite=Lax cookie, Secure in production. It is not a password or a persistent admin session.

The remembered credential authenticates only the field shell and /api/field routes. It never sets session.userId, so Admin, CRM, content, private review media, AI and deployment still require the ordinary eight-hour sign-in. CSRF remains required for field writes; bootstrap supplies a current token. Role changes, disabled/deleted accounts, password/MFA resets and the existing auth_version revocation mechanism invalidate remembered access. Only accounts allowed to submit field work receive this credential.

**Forget this phone** ends remembered access; **Sign out** ends both remembered access and the ordinary session. Existing unsynced device entries are retained. Online checks enforce current permissions; an offline browser cannot receive remote revocation until reconnecting. Protect the phone with its device lock. Clearing browser data/device loss may remove local drafts or login, and browser storage cannot be guaranteed indefinitely. Sign in inside the installed iPhone app; Safari and the installed app can have separate login storage.

## Compatibility and migration

Migration 202612030004 adds nullable activity details and field_devices. Existing entry types, review states, IDs, consent, hashes and photo uploads remain. Version-2 bodies normalize irrelevant fields to null; old bodies retain their original normalization/hash and receive the same receipt on retry. A changed UUID payload still creates a conflict; reviewer comparison/resolution preserves new fields and returns the chosen version to pending review. Offline shell v14 updates code without clearing IndexedDB.

Migration 202612030005 adapts teammate staff-email notices to the chosen Resend setup. The existing customer outbox/worker carries assignment and new-inquiry notices, with separate disabled event switches, shared daily caps, encrypted retry payloads and idempotency. Staff notices contain only a generic event and sign-in link, are skipped after reassignment/access loss and do not send a duplicate customer acknowledgment. No SES role grant or second sending service is introduced.

## Release integration and evidence

This release integrates CRM My leads/quick assignment/reply tracking (#68), page/field bug fixes (#72), and the applicable AI approval/staff-notification behavior from #66. The older #67 permanent-removal implementation is superseded by already merged recoverable staff deletion (#70); attribution, restoration, current roles and account access remain intact. It does not wipe people's passwords or change assignments during deployment. The earlier clean merges include #60, #63, #69, #73, #74 and JavaScript deployment #77. Tye's separate UI/logo work and Trello are excluded.

Focused isolated-database checks cover device scope/expiry/revocation/CSRF, versioned activities, approval, legacy receipts, conflict resolution, example rejection, monthly reporting and staff notices. Desktop/iPhone WebKit exercises cover remembered field-only access, adaptive inputs, local save/reopen and sync exactly once. The local WebKit offline simulation can emit a worker revalidation access-control warning; actual save/reopen/sync assertions passed. Physical-phone acceptance and real provider delivery remain separate. See DEPLOYMENT.md for actual release/migration results; implementation alone does not establish deployment.

Current December 3 review changes, ownership rules, migration ordering and acceptance limits: [Selected review improvements](REVIEW-IMPROVEMENTS.md).
