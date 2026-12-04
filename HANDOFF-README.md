# Start here: transfer SRCA to the organization

Updated December 3, 2026. This entry point travels with the source code. The canonical procedure is [docs/HANDOFF.md](docs/HANDOFF.md), with an Admin-only summary at **Settings → Handoff** (/admin/handoff).

## Transfer sequence

1. Name a primary SRCA owner, backup owner and technical maintainer. Use organization-controlled email, individual MFA and an organization-owned password manager.
2. Establish SRCA ownership of AWS, the permanent domain/DNS, GitHub organization/repository/App, Slack, payments, email and optional SMS, including billing and recovery contacts.
3. Build the organization deployment. Migrate PostgreSQL and private photos together; preserve consent withdrawals, access revocations, audit/publication history and encryption access. Keep the old site until acceptance.
4. Reconnect HTTPS, GitHub deployment/recovery trust, the independent emergency portal, Stripe webhooks, Slack and sender-domain verification using SRCA-owned credentials.
5. SRCA independently verifies staff access, a lead, content publication, phone/offline sync, consent, provider delivery, backup/restore, deployment and costs.
6. Cut over DNS and writes. Rotate all credentials the team knew; remove student website/emergency, AWS, GitHub/App, Slack, DNS and provider access. Disable the temporary test login. Verify former access fails and SRCA access still works.
7. After the agreed retention period and separately approved cleanup, remove only the old SRCA course resources. Preserve organization-owned backups and required audit/consent evidence.

## Current state and unfinished acceptance

- Integration site: https://srca.3-06.is404.net; source: NickWhite0918/srca-intex-2026; Ohio course AWS account: 024505387065. Operational data is private RDS PostgreSQL; private photos are in S3. See [inventory](docs/DEPLOYMENT.md).
- Node 24 / Express / EJS / plain browser JavaScript / PostgreSQL remains the shared stack.
- Stripe uses Jackson's sandbox. That is neither real giving acceptance nor permanent SRCA ownership.
- Slack is connected to the separate SRCA workspace. Transfer its Primary Owner and App control, rotate the webhook/join link and remove students.
- Resend email and optional Twilio SMS are implemented; organization accounts, sender verification and actual delivery acceptance are separate tasks.
- Production live recovery remains disabled. The isolated rehearsal was blocked by the AWS Free-plan RDS instance limit. This guide authorizes no paid-plan upgrade.
- Complete company-approved content/policies, real Android/offline evidence and an independent maintainer rehearsal.
- [Temporary live test access](docs/TEST-LOGIN.md) is full website Admin without MFA for at most seven days when separately enabled. It is not a sandbox or permanent organization owner. No password is stored in Git.

## Working documents

| Need | Document |
| --- | --- |
| Account owners, cutover, rotation and student-access removal | [Detailed handoff](docs/HANDOFF.md) |
| Local setup and shared stack | [README](README.md) |
| Infrastructure and operations | [AWS](docs/AWS.md), [deployment](docs/DEPLOYMENT.md), [runbook](docs/RUNBOOK.md) |
| People and roles | [Staff](docs/STAFF.md), [roles](docs/ROLES.md) |
| Giving and messages | [Donations](docs/DONATIONS.md), [communications](docs/COMMUNICATIONS.md) |
| GitHub App and approved deployments | [Site changes](docs/SITE-CHANGES.md) |
| Independent emergency access | [Database recovery](docs/DATABASE-RECOVERY.md) |
| Data, privacy and budget | [Architecture](docs/ARCHITECTURE.md), [ERD](docs/ERD.md), [privacy approval](docs/PRIVACY-APPROVAL.md), [costs](docs/COSTS.md) |

Never store passwords, API keys, PEM files, dumps, recovery codes or invitation links in Git, chat, Notion or screenshots. Maintain the private account register in SRCA's password manager.
