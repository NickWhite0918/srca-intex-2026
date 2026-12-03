# Selected review changes — December 3, 2026

This release integrates Jackson's #85, latest #88, #89 and #91 plus Tanner's #90, followed by Nick's selected review fixes. Tye's UI/logo work is excluded. No Trello updates are part of this release.

## Behavior and acceptance path

- Public Home has an early giving action and a short focus-area summary. Our work uses three compact sections with optional detail rather than pinned scroll chapters. Stories and the university board show explicitly illustrative examples only when empty; they are not real results or open opportunities.
- General inquiries require name, email, message and processing consent. Type defaults to Other; optional choices are validated when supplied. University and donor paths retain their relevant program/giving questions.
- Triage compares both contact and decision versions. Type, owner, alerts and review history commit together. Earlier overrides remain; accuracy uses the latest decision. Non-assigners cannot record a different owner as an applied decision.
- The phone form combines next steps and private notes, uses Pacific/Guadalcanal dates, distinguishes cached identity from confirmed sign-in and sync, and keeps strong validation until Save is attempted. GPS and photos remain expandable. HEIC is decoded only where the browser supports it; visible JPEG/screenshot guidance and Remove selected photos provide a fallback. Physical iPhone acceptance is still required.
- Field app → Needs correction lists the signed-in person's rejected reports. Correcting returns the same reference to pending and preserves the prior report/review privately. Existing photos/consent remain attached; photo/consent corrections still require the reviewer. An old queue receipt cannot overwrite the corrected report.
- Team invitations automatically use the configured verified Resend sender; without one, the page opens a prewritten mail draft and offers a fallback link. A provider timeout shows uncertain delivery rather than silently retrying. Delivery acceptance is not proof of inbox delivery.
- Guide & settings → Launch & handoff readiness shows actual configuration plus separate human approval evidence. A snapshot or configured sender never becomes a successful rehearsal/delivery claim automatically.
- Fresh enrolled MFA can recover a password-locked account. Password retries no longer extend an active lock. Wrong/used MFA codes still fail; recovery remains CSRF protected and limited to 10 requests per window. Jackson must try a fresh code from his enrolled authenticator after deployment; if it still fails, an Admin can create a private reset link on Team and explicitly choose whether to reset lost MFA.

## Permissions

`content.edit` continues to allow wording edits. `site.propose` and `site.deploy` separately control source proposals and live approvals, with content-editing dependencies. Migration 012 grants both capabilities wherever content editing previously allowed them, including personal overrides. Nobody's existing access is silently removed. Admin remains a fixed full-access bypass. Configure later changes on Team and confirm affected accounts through the existing access-review flow.

## Data and code ownership

- `src/inquiries.js` owns normalized intake validation and the intake transaction; `src/services.js` retains compatibility exports for callers and owns field submission/review/results. Routes handle HTTP; services handle records. No extra application framework. Database recovery uses one separately approved, scoped AWS Lambda.
- `src/site-sections.js` is the editable field registry; `src/content.js` holds code defaults. Published `content_revisions` are the public override source; draft/review/retired revisions remain private. `src/site-copy.js` registers interface wording, not business facts. `src/business-copy.js` resolves published business text consistently for cards, details and initial editing defaults. Edit business text through Site content, not a competing initiatives summary override.
- Migrations are the schema authority. `db/schema.sql` is generated for empty databases; never apply it over production. `docs/ERD.md` describes every migrated table. Worksheet/reference tables are retained for the school deliverable and their existing foreign keys; they are not a second CRM or a reason to drop production relationships. The operational tables include contacts/inquiries, content_items/content_revisions, field_entries/entry_assets/consents, donations/recurring_gifts, staff roles/users, message outboxes and audit/history. Singular worksheet relations such as `story`, `sync_conflict` and `outbound_email` must not replace their runtime counterparts without a separate compatibility migration.
- Shared/public CSS stays in `public/site.css`; staff-only rules load from `admin-base.css` before `admin-ui.css`; inline editing loads `editor.css` only in edit mode. Giving-specific rules live in `giving.css`, inlined only on pages with giving components; the shared sheet remains below the assistant’s 100 KB per-source-file inspection limit. Shared form/navigation rules remain shared. Prettier is pinned as a development-only tool for readable changed JavaScript/CSS; the recovery UI adds only the pinned AWS Lambda client at runtime.
- Overview counts are SQL aggregates over all permitted records. The five-row personal preview is separate from its full counts.
- Field photo decoding and private object storage run outside DB transactions. Finalization rechecks permissions, entry version and partial-upload content under locks. Each attempt has a distinct private object key; failed/losing attempts are removed. Complete partial uploads can finalize again after interruption.
- `site_change_jobs` persists proposal outcomes without API keys, prompts or source. A stale worker becomes an interrupted failure after 15 minutes; restarting a server never automatically repeats paid model calls. Check GitHub for partial branches/PRs before retrying. Key saved and successful API request are separate UI states.

## Migration and deployment

The approved runner must create an available SRCA deployment snapshot, run pending migrations as `srca_migrators`, then deploy the matching application. Pending additions include #88's `202612030008_recurring_gifts`, followed by 009–010 teammate starter/map examples, 012 review integrity/jobs/explicit access, 013 safe new content revisions and private correction history, and 014 acceptance evidence. No destructive schema rollback. Keep these additions when rolling the application back; use forward corrections.

Migration 013 only corrects recognized stale starter/business and sponsorship wording by creating a new published revision. Custom text remains unchanged. Cookie/privacy wording now documents the optional 30-day field credential; policy version is still a draft pending SRCA approval.

Jackson reports that the three recurring-subscription events are enabled on the existing Stripe sandbox webhook, with the same signing secret. This is teammate-provided setup evidence, not a live payment test by this release. The earlier #82 triage migration was applied successfully before release `site-pr84-b456aafb5e-1796318818`.

## Remaining human work

Organization policy approval, DNS/SPF/DKIM/DMARC and real sender delivery, physical phone acceptance, another person's actual handoff exercise, and the separate-target RDS restore rehearsal require their respective owners. Do not deploy Tanner's older staged bundle over a newer main release. The first-week $35 budget remains in force. Nick approved one private Single-AZ 20 GB db.t4g.micro rehearsal target for at most six hours and $1 incremental charges; Tanner must remove it within those bounds. Production is not a restore target. Record rehearsal evidence and cleanup in readiness after it actually happens.

Tye's UI/logo branch was not found in this repository's branch/open/closed PR inventory; its exact link/name is requested before deletion. Do not guess which unrelated branch to remove.

Recovery codes also have an independent per-account 10-attempt/15-minute lock, in addition to the HTTP rate limit. Password retries cannot extend that recovery window or defeat a fresh enrolled MFA recovery. Jackson reported that his actual sign-in problem was user error and is resolved; no account password or MFA reset was performed.

The subsequently merged teammate PR #89 adds project/business management under Site content. Integration keeps published business descriptions in the existing publication workflow (including focus-area cards); structural project edits cannot silently replace that text or change a report-bearing record’s project/business type.
