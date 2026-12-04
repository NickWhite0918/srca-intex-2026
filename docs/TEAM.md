# Team onboarding and collaboration

The team is Nick (`NickWhite0918`), Jackson (`mccleanjackson`), Tye (`t20buck`), and Tanner (`tannermayfield`). Repository invitations were sent on November 30, 2026. Invitees must accept GitHub's invitation before cloning the private repository.

## First session

The shared integration site is https://srca.3-06.is404.net. Use separate local databases for development; this shared environment is not a test-suite target. Nick's initial operator access is described in DEPLOYMENT.md. Each staff member should get their own account and authenticator; do not share Nick's password or MFA. An admin can invite teammates through Manage staff; recipients set their own password and MFA using a private one-time link. See [STAFF.md](STAFF.md).

1. Accept the invitation; clone this repository; follow README.md to run it with your own PostgreSQL database.
2. Ask your AI to read AGENTS.md and the linked docs before generating any feature code. Claude, Cursor and Copilot have small pointer files already included.
3. Sign in as a staff user you create locally; submit an inquiry; record a field entry; approve it; verify the public counters change. This is the common integration path everyone should understand.
4. Agree on feature ownership in the existing Trello board. Pick small complete behaviors rather than splitting all HTML from all backend work. Record actual work time on the relevant Trello card.

Suggested starting areas (a proposal, not assignments): public content/brand; CRM/email; offline field/review/media; database/AWS/verification. Everyone must be able to explain the entire system.

## Change process

- Pull main before starting. Branch names: `feature/short-description`, `fix/short-description`, or `docs/short-description`.
- State the user behavior and acceptance checks on a Trello card or GitHub issue; put its link in the PR.
- Avoid multiple people changing the initial migration or shared schema at once. Each schema change gets a new migration and a brief coordination note before implementation.
- Open a PR to main; describe results and limitations. Ask a teammate to review. Run CI, then merge. Keep the merged PR URL as course evidence.
- Synchronize after merging: `git pull`, `npm ci` if dependencies changed, and `npm run db:migrate` if a migration was added. Back up shared data before shared migrations. Never re-run a destructive schema reset.
- Do not claim branch protection is enforced unless its settings actually are. A private personal account may require a paid GitHub plan for some enforcement; the written PR/review process still applies.

## A reusable AI handoff prompt

> We are building SRCA INTEX 2026. Read AGENTS.md, README.md, docs/ARCHITECTURE.md, docs/REQUIREMENTS.md and docs/TEAM.md. Use the existing Node/Express/EJS/PostgreSQL stack and shared security/services. My assigned behavior is [task]. Inspect the current code and recent changes first. Make the smallest complete change on a feature branch, add an incremental migration only if needed, run the relevant checks, and summarize remaining gaps. Do not change tools, publish unapproved field data, bypass MFA/roles, or commit secrets.

## Shared environments

Local databases are separate; source code and migrations are shared in GitHub. A single AWS environment will be the integration/demo environment once provisioned. Store runtime credentials in AWS Secrets Manager. Do not place AWS access keys in GitHub or in teammates' source files. Configure AWS CLI through the school's supported sign-in method when needed.

The official brief lists the final project deadline as Thursday December 3, 2026 at 11:59 p.m., with presentations Friday December 4. A previously imported Canvas snapshot listed a different Friday time; verify current Canvas submission instructions, and plan to the earlier written project deadline. Take required before-sprint screenshots at the actual time; never reconstruct them after the fact.

## Shared AWS operator access

Tanner and Jackson have separate cross-account SRCA roles, using their own AWS accounts with MFA and one-hour sessions. Jackson's December 2 grant matches Tanner's expanded project policy. Each source account must also allow the exact role switch; see [OPERATORS.md](OPERATORS.md) for identifiers, links, scope and acceptance status. The mistakenly created direct IAM users remain blocked; do not enable their console passwords. Jackson's and Tye's direct database logins remain disabled. Normal web runtime remains separate from owner/migration access. Never share Nick's login.

## Organization ownership

The canonical transition plan is [HANDOFF-README.md](../HANDOFF-README.md) and [docs/HANDOFF.md](HANDOFF.md), also summarized under Admin Settings → Handoff. Transfer account ownership, migrate and verify the application before rotating credentials and removing student access across the website, emergency portal, AWS, database, GitHub/App, Slack, DNS and providers. Temporary shared test access is not a permanent MFA owner and must be disabled before handoff.
