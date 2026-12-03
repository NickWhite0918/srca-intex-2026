# Database backup and restore

## Restore in the staff app

Open **Guide & settings → Database backup & restore** as an administrator. The page lists the latest 14 eligible encrypted automatic and SRCA pre-release snapshots for the configured production instance. Amazon RDS handles daily automated backups. The page shows the active retention and latest recoverable time reported by RDS. No application scheduler is needed. [RDS backup behavior](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.html)

Use **Review latest recovery point** for a service failure when the newest data is believed to be good. Use **Restore** on a snapshot that predates corruption or a bad change. Review the UTC time and confirm the temporary instance charge. Refresh the page to follow the request. When the copy is available, **Verify recovered data** uses the existing database role over verified TLS to check three table counts in read-only mode. A snapshot from before a runtime password change may require operator verification instead. Keep the copy while investigating. **Review removal** removes only the temporary copy after confirmation. [RDS snapshot restore behavior](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_RestoreFromSnapshot.html)

## One-time installation

An AWS infrastructure administrator deploys `infra/database-recovery.yaml` in the source database's account and region with `CAPABILITY_IAM`. Supply the existing RDS identifier, its approved private database subnet and security groups, and the Beanstalk EC2 **role name**. The default target is `srca-portal-recovery`. Keep the production RDS instance, backup retention and public access settings in place. The Lambda execution role can describe backups and provision the designated private copy. Its delete permission is limited to that copy with the project's recovery tag. The web role can invoke only this function. The function has no access to database passwords or Beanstalk deployment actions.

Set `DATABASE_RECOVERY_FUNCTION` to the function ARN from the stack outputs in the existing Beanstalk environment. Deploy the app. The setting is optional elsewhere so development and environments without the function display a setup state. No database migration is needed. Use a non-production stack and approved budget for the first end-to-end AWS test. Check the snapshot list, the latest point, successful private restore, verified TLS/counts and removal. Verify production stays on its original endpoint.

## Production incident recovery

Treat the private copy as a candidate. Preserve the original database and post-restore-point evidence where available. Before any production switch, reconcile valid newer inquiries, donations, field submissions and content changes. Replay or otherwise honor newer staff-access revocations and consent withdrawals. Check the schema against the deployed app, reconcile independent S3 objects and external deliveries, revoke restored sessions and reset links, and arrange a controlled write freeze before cutover. Record the elapsed recovery time and any remaining data gap.

The current app stores staff sign-in and sessions in PostgreSQL. During a complete database outage this page can be unavailable. Recovery during that outage requires a separate, independently authenticated control plane. Production cutover requires coordination with the AWS operator. The in-app action creates and verifies the recovery candidate without altering the live database or triggering outbound integrations.

## JavaScript integration and rehearsal limits

The recovery function uses Node 24/CommonJS; infra/database-recovery-handler.js is its canonical source. Run node scripts/build-recovery-template.js before preparing the CloudFormation change, or use --check to verify its inline copy. The supported runtime supplies AWS SDK v3 for this inline function ([AWS guidance](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html)). The application pins its separate Lambda client in package-lock.json. No Python runtime is required.

The function refuses sources/snapshots larger than 20 GB, uses a private Single-AZ db.t4g.micro, and tags a six-hour cleanup deadline. The deadline is recorded, not an automatic RDS deletion timer: the operator must remove the temporary target before it expires. Nick approved one rehearsal with at most $1 incremental usage and six hours; this does not authorize unlimited later restores or production cutover. The new AWS function/invoke permissions must be explicitly connected before the screen operates. No RDS restore has been started by the integration.
