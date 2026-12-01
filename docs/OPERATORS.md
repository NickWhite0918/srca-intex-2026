# Team AWS operators

Provisioned November 30, 2026 with Nick's explicit approval. This access covers SRCA deployments and database structure work. It does not create website staff accounts or change GitHub repository membership.

## Personal sign-in

Use https://024505387065.signin.aws.amazon.com/console and your own IAM username:

| Teammate | AWS username | PostgreSQL login | Private database secret |
|---|---|---|---|
| Jackson | srca-jackson | srca_jackson | srca-intex/operators/srca-jackson |
| Tye | srca-tye | srca_tye | srca-intex/operators/srca-tye |
| Tanner | srca-tanner | srca_tanner | srca-intex/operators/srca-tanner |

The administrator must first enable each user's console password privately and require a change at first sign-in. No initial AWS password was generated or shared by the agent. Each teammate then changes their password, opens **My security credentials**, creates an authenticator MFA device named exactly their AWS username, signs out, and signs in again with MFA. Project actions are denied until the session has MFA. No long-term AWS access keys were created or permitted by this setup.

The account currently uses IAM console identities; no new AWS Organization, account-plan upgrade or federation service was enabled. Some console panels may show Access denied for unrelated account functions. Use the scoped CLI workflow below rather than broadening privileges to make every panel work.

## Scope and evidence

Group `srca-team-operators`, inline policy `SrcaDeploymentAndMigrations`, permits deployment of versions in application `srca-intex` to existing environment `srca-intex-web`, project diagnostics, source objects under `srca/` in the existing EB source bucket, private database port-forwarding through the current app instance, project snapshots, and each user's own database secret. Read-only AWS discovery can list resource metadata in Ohio. Mutation of unrelated lab resources, IAM administration, database-instance deletion and creation of new environments are not granted.

Deployment authority can affect the live website and its data. The database migration role can read/change project records and alter/drop project tables. Coordinate migrations and keep reviewed changes in GitHub.

AWS Access Analyzer returned no findings for the policy. Fifteen proposed-policy simulations passed, followed by simulations against all three actual IAM users. Separate PostgreSQL 18.6 checks passed for ownership, explicit role selection, new-table runtime grants and denied server-administration privileges. All three real RDS personal logins were verified over a TLS-validated SSM tunnel. Personal console sign-in/MFA and an actual teammate deployment still need teammate acceptance.

## Database structure and migrations

The 19 existing public tables and their owned sequences now belong to the shared NOLOGIN role `srca_migrators`. Named logins use `NOINHERIT` and must explicitly select that role. Do not grant membership in `srca_owner`: that account is also an RDS administrator. Its credential remains operator-only.

For a SQL editor, connect using your personal credential, then run:

```sql
SET ROLE srca_migrators;
SELECT session_user, current_user;
```

For the existing Node migration CLI, set `PGOPTIONS=-c role=srca_migrators` on the migration process. The actual `pg` dependency reads PGOPTIONS; that path was verified in the isolated PostgreSQL check. New objects must be created as the migration role so every teammate can manage them and the existing runtime role receives its default table/sequence grants. Runtime access to Knex migration metadata remains revoked.

Start on current main, create a feature branch, add an incremental migration, update the data model/SQL export and affected code, and test against your own dedicated `_test` database. Review and merge before migrating the shared database. Never run the integration/browser suites against the shared RDS database. Never reapply `db/schema.sql` there.

Before a shared migration create an RDS snapshot named `srca-pre-...` and wait until available. The access-change backup is `srca-pre-team-access-20261130`; a snapshot is not evidence of a tested restore.

## Private connection from CloudShell

Choose **Ohio / us-east-2** and sign in with MFA. Use the project's current CloudFormation outputs for the database hostname and EB resources for the current instance. The tunnel permission is currently pinned to `i-021c819f8e6e51003`; an administrator must update the scoped policy after instance replacement.

In one CloudShell terminal, keep this tunnel running:

```sh
aws ssm start-session --region us-east-2 \
  --target i-021c819f8e6e51003 \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["srca-intex-core-database-pabofhkbdvvi.cxg2eyes4i01.us-east-2.rds.amazonaws.com"],"portNumber":["5432"],"localPortNumber":["55449"]}'
```

In another terminal in the same CloudShell environment, use your reviewed checkout with Node 24 and `npm ci`. The following launches only the migration CLI; it does not print/store the database password. Do not enable shell tracing or print the subprocess environment.

```python
import boto3, json, os, secrets, subprocess

identity = boto3.client("sts").get_caller_identity()["Arn"].rsplit("/", 1)[-1]
assert identity in {"srca-jackson", "srca-tye", "srca-tanner"}
secret = json.loads(boto3.client("secretsmanager", region_name="us-east-2")
    .get_secret_value(SecretId="srca-intex/operators/" + identity)["SecretString"])
env = os.environ.copy()
env.pop("DATABASE_URL", None)
env.update({
    "NODE_ENV": "development",  # migration config only; never use this for the live web process
    "DB_HOST": "127.0.0.1", "DB_PORT": "55449", "DB_NAME": secret["dbname"],
    "DB_USER": secret["username"], "DB_PASSWORD": secret["password"],
    "DB_SSL": "true", "DB_TLS_SERVER_NAME": secret["host"],
    "PGOPTIONS": "-c role=srca_migrators",
    "SESSION_SECRET": secrets.token_hex(32),
    "MFA_ENCRYPTION_KEY": secrets.token_hex(32),
})
subprocess.run(["npm", "run", "db:migrate"], env=env, check=True)
```

Run the snippet only after the backup is available and the reviewed code is ready for its migration. It uses throwaway config-validation keys, not the production web app's session/MFA secrets. RDS CA validation remains enabled using the repository bundle. End your tunnel with Ctrl+C when finished. Passwords may be retrieved privately for an approved database client, but never paste them into chats, GitHub, Trello, screenshots or source files.

## Deploy a merged version

Use the same reviewed checkout. The following is Bash for CloudShell; the S3 prefix is required by the team's policy. The console's automatic root-level source upload may be denied.

```sh
npm run package:aws
VERSION="team-$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)"
aws s3 cp artifacts/srca-beanstalk.zip \
  "s3://elasticbeanstalk-us-east-2-024505387065/srca/$VERSION.zip" --region us-east-2
aws elasticbeanstalk create-application-version --region us-east-2 \
  --application-name srca-intex --version-label "$VERSION" \
  --source-bundle "S3Bucket=elasticbeanstalk-us-east-2-024505387065,S3Key=srca/$VERSION.zip"
aws elasticbeanstalk update-environment --region us-east-2 \
  --environment-name srca-intex-web --version-label "$VERSION"
aws elasticbeanstalk wait environment-updated --region us-east-2 \
  --environment-names srca-intex-web
```

Deploy only a version update; this role does not authorize unrelated infrastructure changes or new environments. Verify Ready/Green health, HTTPS and HTTP redirect, `/readyz`, a signed-in core workflow, and standard CPU credits. Record the commit/version and actual evidence in DEPLOYMENT.md. Keep the additive schema during application rollback; use a compatible prior version or a reviewed forward fix.

A copy of the deployed CRM bundle is available at `s3://elasticbeanstalk-us-east-2-024505387065/srca/crm-e89dd7f-20261130.zip`. It is a deployment bundle, not a replacement for the current GitHub checkout.

## Administrator handoff and revocation

Keep the scoped policy and operational SQL in `infra/team-operator-policy.json` and `infra/team-database-access.sql`. The SQL has already been applied; do not rerun CREATE ROLE statements on the shared database. Runtime credentials and the original owner credential were not rotated.

At handoff, the authorized administrator removes departing users from the IAM group, disables their console access, changes their database roles to NOLOGIN, revokes migration membership, and terminates their active database/tunnel sessions. Handle credential retirement and secret retention through the agreed recovery process. Never delete shared records as part of access removal. Give the recipient their own account/role and rehearse a migration, deployment and restore before retiring the team's access.
