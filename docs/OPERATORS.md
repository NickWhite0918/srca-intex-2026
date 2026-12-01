# Tanner: AWS deployment and database access

## Verified setup

Nick approved Tanner-only cross-account access on November 30, 2026. The destination role `arn:aws:iam::024505387065:role/srca-tanner-operator` exists with the `SrcaTannerOperator` inline policy. Its trust and permissions were read back and compared with the approved policies. Maximum session duration is 3,600 seconds. No new AWS password or access key was created.

The role trusts exactly `arn:aws:iam::859142233241:user/student-admin`, pinned to UserId `AIDA4QCG6DSM3VVUAC6EA`, with MFA required. Those values were confirmed from Tanner's CloudShell screenshot. The policy files in `infra/tanner-*.json` record the applied destination configuration and the source-account permission template.

Tanner has not yet demonstrated a successful role switch, database migration or deployment. Destination-side configuration and IAM policy simulations are verified; end-to-end teammate acceptance is still pending.

## Get in using your own account

1. Sign in to account **859142233241** as **student-admin**, using your own password and MFA. If MFA is not enrolled, enable it for this IAM user, then sign out and back in using MFA.
2. Open [Switch to SRCA Tanner](https://signin.aws.amazon.com/switchrole?account=024505387065&roleName=srca-tanner-operator&displayName=SRCA-Tanner). Account: **024505387065**. Role: **srca-tanner-operator**. Choose Switch Role.
3. Select **Ohio / us-east-2**. Open a fresh CloudShell session after switching; a pre-existing source-account shell must not be mistaken for the destination role.
4. Run `aws sts get-caller-identity`. Expect Account **024505387065** and an Arn beginning `arn:aws:sts::024505387065:assumed-role/srca-tanner-operator/`. This output contains identifiers, not passwords or tokens.

AWS references: [console role switching](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-console.html), [cross-account access](https://docs.aws.amazon.com/IAM/latest/UserGuide/tutorial_cross-account-with-roles.html).

### If switching is denied

First verify the exact source account/user and sign in again with MFA. The source IAM user must also have `sts:AssumeRole` permission for the destination role. A source-account administrator can attach `infra/tanner-source-account-permission.json` to `student-admin` in **859142233241**. This is needed only if its existing permissions do not already allow the operation; an explicit deny or permissions boundary also has to be resolved by that administrator.

Nick's destination account cannot change Tanner's source-account policy. Do not work around a denial by trusting the entire source account, removing MFA, enabling the old direct IAM users, creating long-term access keys or sharing Nick's credentials. Report the error text and `get-caller-identity` output, never session tokens, passwords or MFA seeds.

## What the role permits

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
