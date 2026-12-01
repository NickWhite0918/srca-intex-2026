# Site content publishing

Staff manage public page text, business profiles and stories at `/admin/content` (staff menu: **Content**). Rules live in `src/publishing.js`; route handlers are in `src/routes/content.js`; screens are `views/admin/content*.ejs`.

## What staff can edit

| Kind | Where it appears | Fields |
|---|---|---|
| Page section | The heading and introduction at the top of Home, About, Our work, Impact, Businesses, Get involved and Accountability (`PAGE_SECTIONS` in `src/publishing.js`) | heading (where the page's heading is plain text), introduction |
| Business profile | Each SRCA business (initiatives with kind `business`): the Businesses page and `/initiatives/:slug` | summary, optional longer description |
| Story | `/stories`, `/stories/:key` and the newest three on the Impact page | title, summary, story, optional focus area, optional photo, consent confirmation, private consent note |

A page section that was never edited shows its default text, which is the text the page used before it became editable. Program figures in `src/content.js` (sources, at-a-glance numbers, pillar details) are not edited here.

## Workflow

Every save creates a new numbered version. Nothing is overwritten.

1. **Draft:** an editor or admin saves a draft. The public site doesn't change. Signed-in staff can preview the newest version in place with the **Preview** link (`?preview=<revision id>`). Signed-out visitors never see a draft, even with a preview link.
2. **In review:** the author sends the newest draft for review. A reviewer can send it back to draft.
3. **Published:** another editor or an admin publishes it. **An editor cannot publish a version they wrote.** Admins may publish their own work. The previously published version becomes an earlier version.
4. **Restore:** any version can be copied into a new draft, which then goes through review again.
5. **Take offline / go back to the default text:** removes the published version. The history stays.

Only the newest version can be sent for review or published, so an older draft can never replace newer work. Each request carries the item's version number; if someone else changed the item first, the request is refused with 409 and the editor refreshes.

### Roles and security

- **Viewers** read content and history but can't change anything (403 on every change).
- **Editors and admins** draft, review, publish, restore and take content offline.
- Roles are checked on the server, every change needs the session CSRF token, and all output is escaped (content is plain text, not HTML).
- Every step is recorded in the audit log: `content.draft_saved`, `content.submitted`, `content.sent_back`, `content.published`, `content.unpublished` and `content.restored`.

### Story consent

- A story can't be published until staff confirm that the people in it (or a parent or guardian) agreed to share it on SRCA's website. The private consent note records who agreed and how. It is never shown publicly.
- A story's photo must be an approved field photo that passes the same consent checks as every other public photo (`publicPhotos`). This is checked when publishing and again every time the story is shown. If consent for the photo is withdrawn later, the photo disappears from the story automatically.
- To take a story down after its consent is withdrawn, an editor uses **Take offline**.
- Dedicated story consent records and withdrawal (Tye's cards) can replace the confirmation checkbox later without changing the publishing workflow.

## Data dictionary

Additive migration `202612010002_content_publishing.js` creates two tables.

`content_items`: one row per piece of content.

| Fields | Meaning / constraints |
|---|---|
| id | UUID primary key |
| kind | `page`, `business` or `story` |
| key | Unique lowercase slug: the page-section key, the business's initiative slug, or the story's URL slug |
| label | Staff-facing name (story title, business name or section name) |
| initiative_id | Foreign key to initiatives.id; required for `business`, empty otherwise; unique |
| published_revision_id | Foreign key to content_revisions.id; empty when nothing is published |
| version | Positive optimistic-lock number; increases on every change |
| created_by, created_at, updated_at | Creator (staff_users.id) and timestamps |

`content_revisions`: every saved version.

| Fields | Meaning / constraints |
|---|---|
| id | UUID primary key (also the preview link id) |
| item_id, number | Foreign key to content_items.id and version number; unique together |
| fields | JSON object of the kind's fields (see the table above) |
| state | `draft`, `in_review`, `published` or `retired` (an earlier published version) |
| change_note, restored_from | Optional note for the history; the version number it was restored from |
| created_by, created_at | Author and time |
| submitted_by, submitted_at | Who sent it for review, and when |
| published_by, published_at | Who published it, and when |

Index: item_id with number descending. No content is seeded; the public pages use their default text until staff publish.

## Deployment

Run the migration once through the approved private SSM/RDS TLS connection with `srca_migrators`, as in [DEPLOYMENT.md](DEPLOYMENT.md) and [BUSINESS-PITCHES.md](BUSINESS-PITCHES.md). The new tables need the same app-role grants as other application tables. The migration is additive; if the application is rolled back, keep the tables and do not run the destructive down migration on shared data.

## Verification and limits

- `test/integration.test.js` ("staff content drafts stay private…") covers:
  - invalid drafts, private drafts and signed-out preview links
  - staff preview with escaped output
  - viewer 403 and stale-version 409
  - an editor blocked from publishing their own draft, and an admin publishing it
  - restoring a version and going back to default text
  - audit events
  - business profiles on the public pages
  - stories blocked without consent or with an unapproved photo, and the private consent note never appearing publicly
- Checked by hand on a local copy against the test database: a signed-in editor saving a draft, sending it for review, the self-publish message and the in-page preview, at desktop width and 375 px.
- **Not done:** live AWS deployment, a physical-phone check, rich text or images in page sections, scheduled publishing, side-by-side visual comparison beyond the changed-field highlight, and SRCA's review of the wording.
