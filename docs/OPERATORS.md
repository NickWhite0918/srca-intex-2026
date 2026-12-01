# Tanner cross-account operator access

Current scope, corrected November 30, 2026: **Tanner only, using his existing AWS account**. Do not create passwords or enable the direct IAM users in this account.

## Current verified state

- Direct IAM users `srca-jackson`, `srca-tye` and `srca-tanner` were created under a mistaken interpretation of the requested access method. All three now have an explicit deny-all policy and were removed from `srca-team-operators`. No personal cross-account role has been created yet.
- PostgreSQL roles `srca_jackson` and `srca_tye` are NOLOGIN and their membership in `srca_migrators` was revoked. Their active database sessions were terminated if present.
- Tanner's PostgreSQL login `srca_tanner` remains LOGIN with explicit SET ROLE access to `srca_migrators`. Its password remains private in `srca-intex/operators/srca-tanner`; the blocked direct IAM user cannot retrieve it.
- The 19 existing public tables and owned sequences remain owned by shared NOLOGIN role `srca_migrators`. Future objects created by that role receive default runtime table/sequence grants. Runtime access to Knex migration metadata remains revoked.
- Existing application data was preserved, runtime read access was checked and live `/readyz` returned 200 after the correction. The operator-only private database tunnel was closed.

The IAM users, old empty group, and private secrets were retained as inactive history; they were not permanently deleted. Do not reactivate them as a shortcut.

## Information required from Tanner

Tanner must sign into **his own** AWS account, open CloudShell and run:

```sh
aws sts get-caller-identity
```

Provide only the **Account** and **Arn** fields. No password, access key, session token or MFA seed is needed. If the ARN ends in `:root`, Tanner needs an IAM/federated sign-in identity before console role switching. If it is an assumed-role ARN, identify the underlying IAM role and whether his home account permits `sts:AssumeRole`.

Do not trust an entire external account or guess an ARN. The external identity and its MFA/federation behavior must be verified first. His source identity needs permission to assume the SRCA role, and the destination role must trust that exact identity.

## Planned permission scope

Once Tanner's source identity is known, prepare one cross-account role for the already-approved SRCA release deployment and database migration scope. Bind database-secret access explicitly to Tanner's secret; `aws:username` is not available for assumed-role sessions. Session Manager resume/end permissions must use the AWS session ownership tags and `aws:userid`, rather than the direct-user username pattern. Preserve MFA requirements using the mechanism appropriate to his verified identity.

The former policy in `infra/team-operator-policy.json` is retained as the **inactive direct-user policy history**. It is not a ready-to-attach cross-account role policy. Cross-account trust and permissions have not been granted; do not claim Tanner can already sign in to this project.

## Database migration rules

Connect using Tanner's personal database login through the project SSM tunnel with RDS CA/hostname validation. Select the shared ownership role before schema changes:

```sql
SET ROLE srca_migrators;
SELECT session_user, current_user;
```

For the existing migration CLI use `PGOPTIONS=-c role=srca_migrators`. This was verified with the actual pg dependency against isolated PostgreSQL 18.6. Keep all future shared objects owned by the migration group; do not share or grant membership in `srca_owner`, which is an RDS administrator.

Use a current-main feature branch, reviewed incremental migrations and a dedicated local `_test` database. Back up the shared database before changes; snapshot `srca-pre-team-access-20261130` was available before the ownership setup. Never run the integration/browser suites or the generated create-schema SQL against shared RDS. Scope deployment changes to the existing SRCA environment and source prefix; retain the $35 first-week budget and unrelated lab resources.

The operational SQL in `infra/team-database-access.sql` records the initial bootstrap; `infra/team-access-correction.sql` records the subsequent restriction. Both have already been applied. They are not startup migrations and must not be blindly rerun.
