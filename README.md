# SRCA · INTEX 2026

**Live portfolio:** [Public website](https://srca-intex-portfolio.nickwhite0918.workers.dev/) · [Interactive sample workspace](https://srca-intex-portfolio.nickwhite0918.workers.dev/demo/) · [Hosting and retirement guide](docs/PORTFOLIO.md)

**Course project archive (December 14, 2026):** The free portfolio contains the public site and fictional browser-local CRM, field and review demonstrations. The original Node/Express/EJS/PostgreSQL application remains below as source. AWS deployment and recovery workflows are disabled. Both former AWS course projects have been retired; final checks across 17 enabled regions found no remaining checked billable hosting/storage resources. Use the Cloudflare portfolio links above.

One shared JavaScript application for Solomon Rise & Care Association: public website, staff administration, and an installable offline field app.

**Former AWS team environment:** https://srca.3-06.is404.net. This is a historical assignment link; use the portfolio above. The original [deployment record](docs/DEPLOYMENT.md) is retained as course evidence.

**Organization handoff:** [HANDOFF-README.md](HANDOFF-README.md) gives the transfer and student-access removal sequence. The canonical detailed guide is [docs/HANDOFF.md](docs/HANDOFF.md); Admins also have Settings → Handoff in the app. [Temporary live test login](docs/TEST-LOGIN.md) is a separately enabled, seven-day full-Admin exception; ordinary staff still use MFA.

**Start here:** [Team onboarding](docs/TEAM.md) · [Handoff guide for SRCA](docs/HANDOFF.md) · [Architecture](docs/ARCHITECTURE.md) · [Requirements/status](docs/REQUIREMENTS.md) · [AWS deployment](docs/AWS.md) · [Runbook](docs/RUNBOOK.md) · [AI instructions](AGENTS.md).

## What is connected

- Public inquiry → PostgreSQL contact/inquiry → staff CRM, notes, owner and status pipeline.
- Field entry and compressed photos → durable device queue → authenticated sync → staff review → public metrics/project locations.
- Admin invitation → private password setup → authenticator MFA → shared PostgreSQL sessions and server-enforced page/action permissions, custom roles and scoped lead sharing. [Manage staff](docs/STAFF.md) handles invitations and disabled accounts; [Roles & access](docs/ROLES.md) describes reusable roles, personal exceptions, protected Admin, lead collaborators, the donor directory and restricted Slack onboarding.
- Photo consent/guardian details → publication checks → immediate public-media removal when consent is withdrawn.
- Database migrations, sample initiatives, audit events, tests, and Beanstalk deployment packaging.

This is the first working foundation, not the complete 50-feature project. Sample initiatives are labeled. Public counters start at zero; private staff notes and precise field GPS are not published. The impact page has an interactive island map of approved project and business results, with a preview on the home page.

## Shared stack

| Layer | Choice |
|---|---|
| Runtime | Node.js 24, npm, CommonJS JavaScript |
| Server/pages | Express 5 and EJS; plain HTML/CSS/browser JavaScript |
| Data | PostgreSQL, Knex migrations/query builder, `pg` |
| Login | Password hashing with Node scrypt; OTPAuth TOTP; encrypted MFA secrets; PostgreSQL sessions |
| Offline | Scoped service worker, IndexedDB, UUID receipts, Background Sync where supported |
| Photos | Browser resizing, Sharp validation/WebP compression, private local or S3 storage |
| Hosting target | AWS Elastic Beanstalk on AL2023; RDS PostgreSQL; ACM; Secrets Manager; S3 |
| Checks | Node test runner + Supertest + real PostgreSQL; GitHub Actions |

Do not add React, Next.js, Supabase, a second backend, a second database, or a new package manager without the team's agreement. `package-lock.json` pins the actual package versions.

## Run locally

Install **Node 24**, Git, and PostgreSQL 17 or 18. Each developer uses a separate local database. Docker is optional; `compose.yaml` provides PostgreSQL 17 if preferred.

```sh
git clone https://github.com/NickWhite0918/srca-intex-2026.git
cd srca-intex-2026
npm ci
```

Create an empty database named `srca_development` in PostgreSQL/pgAdmin. Copy `.env.example` to `.env` and set your local connection string. Generate **two different random values** with the following command, using one for `SESSION_SECRET` and the other for `MFA_ENCRYPTION_KEY`:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Then:

```sh
npm run db:migrate
npm run db:seed
npm run staff:create
npm run dev
```

`staff:create` privately prompts for the staff email, display name, role, and password. There are no default staff credentials. On first sign-in, enroll an authenticator app. Open **http://localhost:3000**. Use `/admin` for staff tools and `/field/` for the field app. The development server binds only to your own computer.

For Docker, set `LOCAL_DB_PASSWORD` in your shell, run `docker compose up -d`, and use the matching `srca_local` username/password and `srca_development` database in `.env`. Never commit `.env` or passwords.

## Checks

Create a separate empty database ending in `_test`, for example `srca_test`. The test suite deliberately clears application data in that database and refuses a URL without that suffix.

PowerShell:

```powershell
$env:TEST_DATABASE_URL='postgresql://YOUR_USER:YOUR_PASSWORD@localhost:5432/srca_test'
npm run check
npm test
npm audit
```

Mac/Linux:

```sh
export TEST_DATABASE_URL='postgresql://YOUR_USER:YOUR_PASSWORD@localhost:5432/srca_test'
npm run check
npm test
npm audit
```

The suite covers page shells, inquiry consent/repeat-email matching, role checks, CSRF, MFA/replay rejection, concurrent idempotent submissions, conflicting payload preservation, ten entries with photos, review gating, malformed uploads, and withdrawal. API replay tests do **not** replace the required physical Android airplane-mode exercise. See [verification](docs/VERIFICATION.md).

## Work together

Create a branch from current `main`, keep changes focused, and open a pull request. Run checks and describe user-visible behavior, database changes, and actual test results. Every schema change gets a new migration; never modify a migration already applied on a shared environment. Use the same service functions from HTML routes and JSON endpoints. Update the requirements checklist when a feature's status changes.

Build an AWS source bundle with `npm run package:aws`. Deployment is a separate step: AWS resources, DNS records, and an HTTPS certificate must exist before the app is live. No AWS keys are needed for local development.

## Project sources and ownership

- [Official project brief and grading requirements](https://intex.schuetzler.net/projects/intex-f26)
- [Team FigJam](https://www.figma.com/board/3Z3Xok4FM21ktXnOrBLMeh/?node-id=10435-321)
- [Course DNS portal](https://dns.is404.net/records), namespace `3-06.is404.net`
- [AI assistance disclosure](docs/AI-DISCLOSURE.md)

The team must understand and verify the submitted work. Final content, brand approval, normalization workbook, client policies, and course evidence remain the team's responsibility. No third-party open-source license has been applied to this private client project; ownership/handoff must follow the course and client agreement.

## CRM board

The CRM now includes a five-stage board/list, contact create/edit, related people, version-checked moves, archive/restore and confirmed admin deletion. See [CRM guide and migration/demo notes](docs/CRM.md). Browser/accessibility checks use pinned dev-only Playwright and Lighthouse; run npm run test:browser with a dedicated _test database. Physical-phone and independent acceptance checks remain separate from automation.
