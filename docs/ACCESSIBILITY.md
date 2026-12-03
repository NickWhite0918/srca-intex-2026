# Accessibility release check

Release check for the Trello card "Release QA · Verify accessibility and fix failures before launch". Run on December 2, 2026 against a local build of `main` plus the fixes in this branch.

## How it was checked

- **Automated (axe-core 4, WCAG 2.0/2.1/2.2 A and AA rules)** on 45 page loads:
  - Every public page at desktop (1280 px) and phone (375 px) width.
  - Signed in as an admin: Overview, CRM board and list, a contact, field review, an entry, content, team and donations.
  - The field app.
  - Scroll-driven sections were checked at their starting (least visible) state, which is what a visitor sees before scrolling.
- **Lighthouse accessibility** (Lighthouse 13, headless Chrome).
- **Keyboard and markup:**
  - The first Tab reaches "Skip to content", and Enter moves to the main content.
  - The focus outline is visible (3 px solid).
  - The Give box works with Tab and the arrow keys.
  - Required fields use native validation, and server-side errors set `aria-invalid` and `aria-describedby` with a `role="alert"` summary.
  - Every image on Home, Our work, About and Businesses has `alt` text.

## Results

| Check | Before | After |
|---|---|---|
| axe violations (public, staff, field) | 2 rules: color contrast on Our work, Businesses, Accountability; target size on two staff back links | **0** |
| Lighthouse accessibility: Home, Get involved, Accountability, Our work, Pitch, Contact, Staff sign-in, Field app | — | **100** on every page |

## What was fixed

- **Scroll-reveal text faded too far.** Text that brightens as you scroll started below readable contrast:
  - Our work: the "Why it matters" words.
  - Accountability: the review path, the oversight ledger and the village steps.

  Each one now starts at a readable contrast (3:1 for large text, 4.5:1 for body text). The motion still plays, and the review-path descriptions no longer fade at all.
- **Business pitch panel:** the eyebrow yellow and step text on green were raised to pass 4.5:1.
- **Education accent number:** `--strong` changed from `#c98a00` to `#b07800`, which is 3.8:1 on white.
- **Small "← back" links on staff pages** (field entry, CRM contact) now have a 24 px tall tap area (WCAG 2.2 target size). The layout doesn't move.

## December 3 rerun

Run on December 3, 2026 against a local build of `main` plus the overnight polish PRs, with synthetic data (approved field entries, so map pins appear).

- **axe** (`scripts/a11y-audit.js`, 42 page loads: public pages at 1280 and 375 px, signed-in staff pages, the field app): one rule, `target-size`, on `/impact-map` at phone width. The project pins sit close together around Honiara, so their 16 px dots have less than 24 px of spacing. WCAG 2.5.8 allows this when an equivalent control exists; the "Across the islands" list beside the map links to the same sites. Enlarging the pins would still overlap while sites cluster, so they were left as they are.
- **Lighthouse** (mobile): accessibility 100 on Home, About, Our work, Get involved, Contact, Accountability, Businesses and Staff sign-in; 96 on Impact (the same pins).

## Not covered by this check

- A full screen-reader walkthrough (VoiceOver or NVDA) has not been done. Automated tools catch roughly a third to half of issues, so a score of 100 is not proof of full WCAG 2.2 AA conformance.
- Real Android device testing of the field app is tracked on the field QA cards.

To rerun: start the app, then `BASE_URL=http://localhost:3000 node scripts/a11y-audit.js [test-admin-creds.json]` (exits non-zero on any violation), and `npx lighthouse <url> --only-categories=accessibility` for scores.
