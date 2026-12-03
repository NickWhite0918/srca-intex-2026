# Site content publishing

Staff manage public page text, business profiles and stories at `/admin/content` (staff menu: **Content**). Rules live in `src/publishing.js`; route handlers are in `src/routes/content.js`; screens are `views/admin/content*.ejs`.

## What staff can edit

| Kind | Where it appears | Fields |
|---|---|---|
| Page text | All defined in `src/site-sections.js`, each with its own fields | |
| · Introductions | The heading and introduction at the top of Home, About, Our work, Impact, Businesses, Get involved and Accountability | Heading (where the page's heading is plain text), introduction |
| · Focus areas | Education, Clean water & shelter, and Job creation, on the Home panels, Our work chapters and focus-area pages | Heading, introduction, one-line summary, each item's title and text, note |
| · Get involved paths | Donors, universities and businesses | Heading, introduction, each way to help |
| · Contact teams | Contact cards on Get involved, Contact and the thank-you page | Team name, optional person's name and email, what they help with |
| · Founders | About page | Names, summary, more about them |
| · Accountability rows | Funding and oversight checklist | Each row's title and text |
| Page photo | 16 photos: banners, focus-area panels and openers, repair before/after, the Accountability window, and the About photos (`PHOTO_SLOTS`) | Uploaded photo (resized to the slot and converted to WebP) and its alt text |
| Business profile | Each SRCA business (initiatives with kind `business`): the Businesses page and `/initiatives/:slug` | summary, optional longer description |
| Story | `/stories`, `/stories/:key` and the newest three on the Impact page | title, summary, story, optional focus area, optional photo, consent confirmation, private consent note |

Anything never edited shows its default text or photo, which is what the page used before it became editable. Published text is applied to a per-request copy of `src/content.js`, so views keep reading `content.…`. **Program figures and their sources** (the At a glance numbers, focus-area stats and source notes) are deliberately not editable, because they come from SRCA's records.

**Page photos:**
- **Adjusting:** the editor shows the photo's full original. Staff click the part that matters most (the focus point), choose a zoom from 100–300%, and see a live "how it will look" preview, with a reset button. There are no sizes or code to type.
- **Server-side crop:** the server crops the original to the slot's exact size with the same math (`src/site-photos.js`) and saves a new WebP version, so every adjustment can be reviewed, published and restored.
- **New photo:** a JPEG, PNG or WebP of up to 12 MB. The original is kept (rotated upright, at most 2,400 px) so it can be re-adjusted later. Photos SRCA hasn't replaced use the bundled file as their original.
- **Storage:** photos are stored privately, the same way as field photos (local disk or S3).
- **Serving:** `/site-photo/<revision id>` serves a photo to everyone only once it's published. Signed-in staff can also see drafts. Originals are staff-only.
- **Where files come from:** both files are set only by the server, never by a form field, so a request can't point a page photo at another stored file (a test checks this).
- **Undo:** **Go back to the original photo** restores the bundled file.

## All text is editable

- **Fixed wording:** every piece of fixed wording on the public pages is written as `t('page.key', 'Default text')` in the views: headings, paragraphs, labels, button text and small print. `src/site-copy.js` finds these calls when the app starts and builds one **"<Page> · all wording"** section per page, plus **Shared footer and panels**. Each phrase is labelled with its current text, in page order.
- **Adding wording:** new wording added to a view with `t()` becomes editable automatically. Text nobody has edited keeps its default, and a field a form doesn't send keeps its current text.
- **Figures and lists from `src/content.js`:** these are editable sections too:
  - At a glance figures and their source
  - each focus area's headline figure and source
  - mission and About facts
  - Solomon Islands figures and timeline
  - the quote
  - the business model, pilots and example pitch ideas
  - Get involved button labels
  - Accountability registration, review steps, village steps, priorities and values

  Figures are SRCA's reported numbers, so update them together with their source.
- **Not editable through wording mode:** business-record values, layout, colors and animations. The inline editor below also supports registered navigation and Admin interface wording.

## Edit mode (editing on the page)

Editors and admins can switch **Edit mode: On** in the staff bar. While it's on:
- A red **EDIT MODE IS ON** banner runs across the top of every page, with **Edit all wording on this page**, **Footer wording** and **Turn off edit mode** buttons.
- Each editable part of a public page has a dashed red outline and an **Edit** button: introductions, focus areas, Get involved paths, contact teams, founders, Accountability rows, page photos, business profiles and stories.
- **Edit** opens that part's normal editor in a side panel on the page, using a compact layout (`?embed=1`). The same rules apply: drafts, review, admin "Save and publish now", and photo upload.
- After saving, the page reloads on its own. A published change shows as live, and a draft opens as a staff-only preview of that page.

Edit mode is stored in the staff member's session. Viewers can't turn it on, and visitors never see the outlines or buttons. Views mark editable parts with `edit('kind:key', 'label')`, which adds `data-edit` attributes only while edit mode is on, and `public/edit-mode.js` adds the buttons and panel. `/admin/content/open?target=kind:key` sends the panel to the right editor.

## Workflow

Every save creates a new numbered version. Nothing is overwritten.

1. **Draft:** an editor or admin saves a draft. The public site doesn't change. Signed-in staff can preview the newest version in place with the **Preview** link (`?preview=<revision id>`). Signed-out visitors never see a draft, even with a preview link.
2. **In review:** the author sends the newest draft for review. A reviewer can send it back to draft.
3. **Published:** another editor or an admin publishes it. **An editor cannot publish a version they wrote.** Admins may publish their own work, and can use **Save and publish now** to publish in one step without review. That step is recorded as `content.published` with `without_review: true`. The previously published version becomes an earlier version.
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

Additive migration `202612010003_content_publishing.js` creates two tables.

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


## Click-to-edit wording (December 2, 2026)

Turn **Edit text** on in the staff workspace, or use the public staff bar's edit-mode switch. It stays on the current admin page. Click a heading, paragraph, link label or button label and type directly in place. Keyboard users focus the wording and press Enter; Ctrl/Cmd+Enter saves a draft, Escape cancels. The bottom bar offers Save draft, Admin-only Publish text, Draft & history and Cancel. Saving updates the page without reloading; the staff preview URL preserves the saved section when refreshed. Visitors keep seeing the published revision until publication. Publish text uses the existing audited Admin direct-publish action. Other content editors save public drafts and use the existing review flow.

**Browse / use forms** temporarily restores normal links and form buttons; switch back to edit wording. Existing record forms still manage contacts, donations, notes, roles and access. Their values, counts, pipeline statuses and permissions are not inferred to be editable copy. Admin-interface wording and staff navigation are Admin-only; public content editors retain their existing content permissions. This does not add a new role permission or grant access to hidden admin pages. Photo and complex section controls remain available through Section settings/the photo button. Native control hints and dropdown wording can be managed in their registered wording section where applicable.

All changes use registered page fields, ordinary escaped text, existing numbered revisions and optimistic versions. Saving one field preserves the other fields in that section. A stale version returns 409 and keeps the typed text in the browser; copy it before canceling and reopening to review the latest draft. Failed requests also retain typed text for retry. Unsaved wording is not durable across device/browser loss; it is not autosaved. Shared wording can appear in several places, so the editor labels it Shared wording. Previewing several independently saved sections together is not implemented: the existing preview URL selects one section revision at a time.

`ui(key, default)` registers and renders literal wording; `inlineField(target, field, value)` and `inlineValue(contentPath, value)` bind existing public content fields. `src/site-copy.js` discovers literal calls in templates. `scripts/mark-inline-copy.js` is an explicit source-maintenance helper for literal HTML text and accessibility attributes. It never converts EJS record expressions, scripts, input values or textarea contents into copy. Keys are stable after registration; do not regenerate keys merely because defaults change. New wording requires no migration: it uses existing page content items/revisions. See `src/inline-copy.js` and `/api/content/inline` for bindings and permission checks. No arbitrary selector, HTML or business-record update endpoint exists.

Focused `_test` integration checks cover drafts/publication, sibling preservation, escaping, invalid targets, CSRF, Admin-only admin copy, viewer/editor limits and simultaneous versions. Actual Chromium desktop and iPhone WebKit flows cover keyboard editing, save without reload, refresh, private previews, publication, cancel, failed requests, stale tabs and normal record forms in Browse mode. These are browser-emulation checks; physical-iPhone acceptance remains separate.

## Personal AI wording assistant

**Ask AI** in edit mode lets each editor connect a personal OpenAI, Claude or Gemini API key for that sign-in, choose a supported model and ask about selected descriptive wording. Suggestions have an editable before/after preview and Apply to draft; they never publish automatically or change record forms/permissions. Paid API usage is charged to the connected account, with explicit consent, bounded requests and no shared SRCA fallback. Keys are encrypted in the existing session and never returned. See [setup, billing, privacy and acceptance limits](EDITOR-AI.md).

Current December 3 review changes, ownership rules, migration ordering and acceptance limits: [Selected review improvements](REVIEW-IMPROVEMENTS.md).
