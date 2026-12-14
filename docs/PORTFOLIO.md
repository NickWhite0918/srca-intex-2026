# Free portfolio archive

On December 14, 2026, Nick confirmed that the course project is finished and chose a public website plus interactive sample admin demo. He also included the separate cougarcalc course lab in the AWS retirement scope. Preserve the original source, assignment evidence and private backups; do not resume the unfinished recovery work.

## Build and host

```sh
npm ci
npm run build:portfolio
```

Upload only `artifacts/portfolio` to a free Cloudflare Pages project, or connect the repository with build command `npm run build:portfolio` and output directory `artifacts/portfolio`. No Pages Functions, Workers script, R2, database, API keys or environment secrets are required. A free `pages.dev` address is sufficient and can be shared by all four teammates. Do not upload the repository root, private backup files, `.env` or AWS exports. Keep the Cloudflare account on a free plan.

The 21 public pages in `portfolio/pages` are pre-rendered from the repository's real EJS templates using an isolated local synthetic database. They preserve the original styling and assets. They are an archival snapshot, not a public claim of current SRCA results. The admin workspace is a separate, clearly labeled simulation using fictional people and browser-local records. The original authenticated server and data model remain unchanged in source. No password is needed for this demo because it contains no protected organization data.

The demo supports CRM board/list filters, stage movement, ownership, notes, response counts, archive/restore, local content preview, role previews, field report capture and local review. A service worker caches the demo field shell after an online visit. Photo examples stay in browser storage; visitors should use non-personal images. “Simulate sync” moves a report into the same browser's sample review list; it does not test or claim a real server upload. Reset clears that browser's fictional records. This is an intentionally smaller portfolio experience, not a replacement operational system.

Payments, public contact/pitch submissions, email, SMS, Slack, AI, GitHub deployment and database recovery are disconnected. No demo changes are shared with other visitors. External links to the public source repository and an illustrative OpenStreetMap iframe remain available. The static distribution has no backend or runtime billing dependency. Check current Cloudflare free-plan limits before a future expansion.

To refresh the public snapshot, use an empty dedicated LOCAL `_test` PostgreSQL database with no production credentials:

```sh
PORTFOLIO_DATABASE_URL=postgresql://localhost/srca_portfolio_test node scripts/snapshot-portfolio.js
npm run build:portfolio
```

This optional refresh applies the original migrations and synthetic seed data. Normal Cloudflare builds read the checked-in HTML and never contact PostgreSQL. Published CMS overrides stored only in the former live database are not included in this source-based snapshot; preserve them in the private backup before retiring AWS.

## Demo path and verification

1. Open `/`, then choose **Try the workspace**.
2. Open Donors & Partners, expand a card and change its stage. Open the contact and record a response.
3. Save a fictional field report, open the locally saved item, simulate sync and approve it under Review.
4. Preview Viewer under Team; relationship mutation controls become read-only. Restore Admin in Team.
5. Edit the sample home headline under Site content, then view the public home page in the same browser.

Focused checks: `npm run check`; `node test/portfolio-browser.js` (installed Playwright Chromium/WebKit required). The latter checks desktop and iPhone-sized browsers without AWS or a database. Physical phone and final Cloudflare URL verification must be reported separately.

## AWS retirement — completion gate

At this change, Cloudflare publication, live inventories, database/media backups and AWS deletion have **not** been completed. Do not infer zero AWS charges from this code change. Source ZIP: `SRCA-Completed-Application-e66c849.zip` was created locally from the original completed commit, before portfolio changes. The original Beanstalk saved-configuration assignment files are retained separately.

Before final deletion approval, inventory both SRCA and the cougarcalc lab across enabled regions. Export each necessary PostgreSQL database to a private off-AWS archive, verify dump contents, download private photo objects and needed versions, preserve application settings/schema/evidence, and record file hashes. Do not commit backups, customer records or credential exports. Preserve required encryption material privately if needed to restore the original application.

After the new portfolio URL and archives are verified, present exact resources and obtain permanent-deletion confirmation. Terminating Beanstalk alone is insufficient: verify RDS production/recovery/lab instances, retained snapshots/backups, S3 versions and incomplete uploads, EC2/ALBs, EBS/EIPs, DynamoDB/PITR, Secrets Manager, CloudWatch and any leftover rehearsal resources. CloudFormation retention policies and RDS deletion protection can leave billable resources behind. Never delete unrelated resources discovered outside the approved projects without checking scope.

The two AWS deployment/recovery GitHub workflows are intentionally disabled in this change; remove stale AWS OIDC/runtime/operator integration access during the final retirement so historical workflow versions or the old site cannot recreate resources. Check subscriptions, support plans, other regions and billing after cleanup. Previously accrued usage and delayed billing may still appear even after ongoing resources are removed.

Record the final Cloudflare URL, archive verification, deletion inventory and billing follow-up here after those steps actually complete. No Trello updates are part of this task.
