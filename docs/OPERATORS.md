# Teammate AWS deployment and database access

## Jackson access — December 2, 2026

After Nick confirmed the final grant, `srca-jackson-operator` was created for verified external identity `arn:aws:iam::966837226084:user/student-admin`, pinned UserId `AIDA6CG75JJSGWKSOPR5O`. MFA is required; sessions last at most one hour. Its inline `SrcaJacksonOperator` policy exactly matches Tanner's current expanded policy below (23 statements; canonical sorted JSON SHA-256 `a657f9a25123f7e5be9da7a5db5261760b412e6d0152513e680eb7204fb0ede6`). AWS validation returned no findings. Saved trust, inline policy and session duration were read back and matched. No managed policies were attached. Live EB health remained Green. Jackson's successful source-account assumption is still pending his acceptance.

Jackson signs into his own account as `student-admin` with MFA, then opens [SRCA-Jackson](https://signin.aws.amazon.com/switchrole?account=024505387065&roleName=srca-jackson-operator&displayName=SRCA-Jackson). His source account must permit the exact role ARN in [jackson-source-account-permission.json](../infra/jackson-source-account-permission.json). The saved trust is [jackson-role-trust.json](../infra/jackson-role-trust.json). This does not enable the old direct IAM login or the disabled `srca_jackson` database login. The expanded project role can privately retrieve the owner secret for administration; never paste it into chat, Git or Notion. Normal web runtime remains `srca_app`.

## Expanded project access — December 1, 2026

Nick authorized full SRCA project operational access for Tanner, superseding the earlier operator-only scope and owner-secret exclusion. The policy in [tanner-project-admin-policy.json](../infra/tanner-project-admin-policy.json) was applied and read back on December 1, 2026; Nick subsequently confirmed it should remain in place. The existing role name and verified external identity stay the same, with MFA and a one-hour session maximum.

The expansion manages SRCA application versions/configuration/deployment, its RDS resources and backups, private photo storage, the shared source bucket's `srca/` objects, project stacks, current project compute/network/load-balancer/scaling/certificate resources, project logs/alarms and project secrets. This includes the OwnerPasswordArn credential for database-administration work such as creating a separate candidate database. It permits destructive operations on project resources and private data access. It does not grant account-wide AdministratorAccess, IAM permission/trust administration, billing administration or write access to unrelated lab resources. Newly replaced resources may need the exact ARN inventory updated; project-tagged EC2 resources are also covered.

AWS Access Analyzer returned zero findings after removing redundant resource ARNs; 15 allow/deny simulations passed, including owner-secret read, deployment/database administration, project deletion permissions, unrelated-resource denial and IAM self-escalation denial. These are permission checks, not an actual database redesign, secret retrieval or teammate deployment test. Compact policy SHA256: `90abe6fd362668a66d24ba5ce170575085726564c7f96905a6f637742586c88f`.

Tanner should switch back to his source identity and assume the same role again after the grant. Retrieve credentials privately in Ohio; never print passwords, access keys or session tokens. Normal reviewed app migrations can still use `srca_tanner` with `SET ROLE srca_migrators`. The owner login is `srca_owner`; use it only when the operation needs database-administration privileges, and discard it from the process environment afterward. Keep the app runtime on `srca_app`.

A separate `srca_normalized` database is a candidate replacement, not an automatic production cutover. Preserve current data, staff/MFA, consent/history and offline receipts; prepare the application changes, data mapping/migration, focused workflow verification, backup and recovery plan. Coordinate with Nick before switching the live app. The $35 first-week budget and current stack remain the project constraints. This access expansion itself does not create a database, change production data, rotate credentials, deploy code or provision capacity.

For recovery, the prior limited policy remains in [tanner-operator-policy.json](../infra/tanner-operator-policy.json); it is historical after the expansion. An owner can restore that policy deliberately. Removing IAM access cannot undo secrets already retrieved: coordinate database sessions and any required credential rotation on revocation. Existing role trust and source-account permissions are unchanged. Other direct IAM users remain blocked.

## Original verified setup (historical limited scope)

Nick approved Tanner-only cross-account access on November 30, 2026. The destination role `arn:aws:iam::024505387065:role/srca-tanner-operator` exists with the `SrcaTannerOperator` inline policy. Its trust and permissions were read back and compared with the approved policies. Maximum session duration is 3,600 seconds. No new AWS password or access key was created.

The role trusts exactly `arn:aws:iam::859142233241:user/student-admin`, pinned to UserId `AIDA4QCG6DSM3VVUAC6EA`, with MFA required. Those values were confirmed from Tanner's CloudShell screenshot. The policy files in `infra/tanner-*.json` record the applied destination configuration and the source-account permission template.

Tanner reported successful role/CloudShell access through the screenshots shared with Nick. Destination-side configuration and IAM simulations were verified; an independently observed teammate database migration or deployment remains pending acceptance.

## Get in using your own account

1. Sign in to account **859142233241** as **student-admin**, using your own password and MFA. If MFA is not enrolled, enable it for this IAM user, then sign out and back in using MFA.
2. Open [Switch to SRCA Tanner](https://signin.aws.amazon.com/switchrole?account=024505387065&roleName=srca-tanner-operator&displayName=SRCA-Tanner). Account: **024505387065**. Role: **srca-tanner-operator**. Choose Switch Role.
3. Select **Ohio / us-east-2**. Open a fresh CloudShell session after switching; a pre-existing source-account shell must not be mistaken for the destination role.
4. Run `aws sts get-caller-identity`. Expect Account **024505387065** and an Arn beginning `arn:aws:sts::024505387065:assumed-role/srca-tanner-operator/`. This output contains identifiers, not passwords or tokens.

AWS references: [console role switching](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-console.html), [cross-account access](https://docs.aws.amazon.com/IAM/latest/UserGuide/tutorial_cross-account-with-roles.html).

### If switching is denied

First verify the exact source account/user and sign in again with MFA. The source IAM user must also have `sts:AssumeRole` permission for the destination role. A source-account administrator can attach `infra/tanner-source-account-permission.json` to `student-admin` in **859142233241**. This is needed only if its existing permissions do not already allow the operation; an explicit deny or permissions boundary also has to be resolved by that administrator.

Nick's destination account cannot change Tanner's source-account policy. Do not work around a denial by trusting the entire source account, removing MFA, enabling the old direct IAM users, creating long-term access keys or sharing Nick's credentials. Report the error text and `get-caller-identity` output, never session tokens, passwords or MFA seeds.

## Original limited policy permissions (historical after expansion)

- Upload/read release ZIPs under the existing EB source bucket's `srca/` prefix, create SRCA application versions and deploy versions to **srca-intex-web**.
- Read deployment diagnostics and selected infrastructure metadata; use CloudShell in Ohio.
- Open the approved SSM remote-host port-forward through instance **i-021c819f8e6e51003** and resume/end only the role session's own tunnels.
- Retrieve only Tanner's private database credential, `srca-intex/operators/srca-tanner`.
- Create project RDS snapshots named `srca-pre-*` before migrations.

The role has no IAM administration or RDS instance-deletion permission. Migration privileges intentionally allow editing project tables and their data, including destructive SQL; use reviewed migrations and backups. Deploying application code also gives that code the existing app runtime's capabilities. Keep the first-week $35 budget and existing capacity; do not add resources or modify the unrelated lab.

## Database connection and migrations

RDS remains private. Database **srca** is at `srca-intex-core-database-pabofhkbdvvi.cxg2eyes4i01.us-east-2.rds.amazonaws.com:5432`. Tanner's personal database login is **srca_tanner**. Retrieve its password privately from its own Secrets Manager secret; never put it in Git, chat, screenshots or shared commands.

Open a tunnel from a terminal running the destination role:

```sh
aws ssm start-session --region us-east-2 \
  --target i-021c819f8e6e51003 \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["srca-intex-core-database-pabofhkbdvvi.cxg2eyes4i01.us-east-2.rds.amazonaws.com"],"portNumber":["5432"],"localPortNumber":["55449"]}'
```

Leave that terminal running. In a second terminal, configure the existing migration CLI with loopback host/port, database `srca`, user `srca_tanner`, its private password, `DB_SSL=true`, and `DB_TLS_SERVER_NAME` set to the actual RDS hostname above. Retain the bundled RDS CA and hostname verification. The Session Manager plugin is needed for a local AWS CLI; CloudShell includes it. Keep local secrets in ignored environment settings.

Use `PGOPTIONS='-c role=srca_migrators'` on migration connections, or explicitly select the role in SQL:

```sql
SET ROLE srca_migrators;
SELECT session_user, current_user;
```

Expected identities: `srca_tanner` / `srca_migrators`. The NOLOGIN migration group owns the 19 existing public tables and owned sequences. Future objects created by it receive default runtime grants. Runtime access to Knex metadata remains revoked. Do not grant membership in `srca_owner`, which is an RDS administrator.

Use current-main feature branches, reviewed incremental migrations and a separate local `_test` database. Create and wait for a project snapshot before a shared schema change. Never run tests, seed/reset scripts, migration rollback or the generated create-schema SQL against shared RDS. Close your tunnel after work.

## Deploy a reviewed release

Follow README and DEPLOYMENT.md. Package the reviewed merged source with `npm run package:aws`; upload its ZIP to a unique `srca/` key in `elasticbeanstalk-us-east-2-024505387065`. Create a unique application version in **srca-intex** and deploy that version to **srca-intex-web**. Verify the uploaded checksum, deployment health, HTTPS, core flows and standard CPU credits. Keep the previous working version for rollback. Do not change runtime secret references or run migrations automatically at startup.

## Revocation, history and handoff

To revoke destination access, an authorized account administrator removes the role trust/permissions and revokes active role sessions; database sessions and `srca_tanner` LOGIN/migration membership must be handled separately when revoking database access. Do not share this role with another person's source identity; authorize a separately scoped role for a future recipient.

The wrongly created direct users `srca-jackson`, `srca-tye` and `srca-tanner` remain explicitly blocked and outside the old group. Jackson/Tye database logins remain NOLOGIN with migration membership revoked. Do not re-enable them. The old group and secrets are retained inactive history.

`infra/team-operator-policy.json` is the inactive direct-user policy history, not the active role policy. `infra/team-database-access.sql` and `infra/team-access-correction.sql` record already-applied operations; never blindly rerun them. The active role files are the Tanner-specific JSON files. New owners should receive separately authorized access, verify it, then coordinate revocation of prior access; do not transfer passwords or MFA secrets.
