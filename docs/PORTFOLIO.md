# Free portfolio archive

On December 14, 2026, Nick confirmed that the course project is finished and chose a public website plus interactive sample admin demo. He also included the separate cougarcalc course lab in the AWS retirement scope. Preserve the original source, assignment evidence and private backups; do not resume the unfinished recovery work.

## Live portfolio

- Public site: https://srca-intex-portfolio.nickwhite0918.workers.dev/
- Interactive sample workspace: https://srca-intex-portfolio.nickwhite0918.workers.dev/demo/
- Cloudflare service: `srca-intex-portfolio` on Nick's existing account.
- Published December 14, 2026; initial deployment version `22b7241c`.
- Asset-only Workers hosting: no Worker script, bindings, database or runtime secrets. Cloudflare's dashboard confirms these requests are served at no charge. See [static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
- Direct ZIP upload, HTML handling `auto-trailing-slash`, assets directory `/`, not-found handling `none`.

Live verification covered public pages, CRM stage changes surviving reload, local field saving and simulated sync to Review. This is a portfolio simulation, with no organization data or real transactions.

## Build and host

```sh
npm ci
npm run build:portfolio
```

Run the build, ZIP the **contents** of `artifacts/portfolio` with `index.html` at the ZIP root, then use Cloudflare Workers & Pages → `srca-intex-portfolio` → upload a new deployment. Retain the static-only configuration above. This project uses the free `workers.dev` address and is not connected to Git for automatic publication. A future Cloudflare Pages connection can instead use build command `npm run build:portfolio` and output directory `artifacts/portfolio`. No Pages Functions, R2, database, API keys or environment secrets are required. Share the public URL with all teammates. Upload only the portfolio output, never the repository root, private backup files, `.env` or AWS exports. No new paid plan or service was enabled.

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

## Private archives and AWS retirement

Completed December 14, 2026. Both SRCA and cougarcalc AWS deployments were removed after the private archives and free portfolio were verified. The final audit across 17 enabled regions reported no remaining checked resources: RDS instances/clusters/snapshots/retained automated backups, active EC2 instances, EBS volumes/snapshots, load balancers, public IP allocations, NAT gateways, Lambda functions, DynamoDB tables, Secrets Manager records, log groups and metric alarms. Global checks also found no S3 buckets, CloudFront distributions, Route 53 zones, active Beanstalk environments, project Cognito pools, SRCA IAM roles or project stacks. Scan errors: zero.

The original completed source was archived locally as `SRCA-Completed-Application-e66c849.zip` before the portfolio changes. Its SHA-256 is `64a9f5a00aef8d14b4f01d0c5b471e6de62dff71179986e2d4aa520ae06adfb4`. Beanstalk saved-configuration assignment evidence remains separate.

The private `SRCA-and-Course-Lab-Private-Backup.zip` is stored outside this public repository on Nick's Windows computer. It includes database exports, all 19 private photo versions, both current deployment bundles, configuration/templates, recovery directory metadata and necessary credentials. Do not publish or commit it. SHA-256: `ad3d84cae11d326108a157db18e32b9030d3fd976fda843d94c3318fb7ebfbaf`.

All five logical database exports restored successfully in local PostgreSQL verification, including the three application databases and two default `postgres` exports. All 19 photo versions matched hashes. The course lab's one table/eight records were exported as schema plus CSV because its runtime login could not read a sequence's current counter; its verified restore script rebuilds that counter from preserved record IDs. Historical AWS snapshots are not retained as separate off-AWS restore points.

Nick explicitly confirmed permanent cleanup of both SRCA and cougarcalc: two Beanstalk environments and associated compute/load balancers, all three RDS instances and 27 snapshots, all three S3 buckets and versions, project recovery/login services, secrets, logs, stacks and SRCA AWS deployment/operator access. The prepared manifest was pinned to account `024505387065`, Ohio, SHA-256 `1175001c6e57bd88e562ad5dcc532258fa2976db7bcabef9b7c8ab228a518043`. GitHub access and the Cloudflare portfolio are retained. The first API page omitted two Stripe secrets; both were confirmed in the private credential archive and removed under the approved SRCA cleanup scope (12 project secrets total). All 27 snapshot records were absent at final verification. The last core stack was removed after verifying its database was already gone; no live database was retained. No Trello changes were made.

The unfinished live-recovery rehearsal was not resumed or activated. The existing AWS deployment and recovery workflows remain disabled. The account itself remains open with the owner's login and free baseline account/network configuration. Previously accrued usage and delayed billing can still appear; the audit verifies the listed resources, not future activity by the account owner. AWS may retain a free DynamoDB SYSTEM backup for 35 days after table deletion ([AWS documentation](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BackupDetails.html)); no new table or restore was created.
