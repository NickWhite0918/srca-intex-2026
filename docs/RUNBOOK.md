# Operator and handoff runbook

## Daily development

Pull current main, `npm ci`, review new migrations, migrate your local DB, run the app, and use a feature branch. Never point `TEST_DATABASE_URL` at the shared database. Do not change the stack or shared table contracts independently. Review [team workflow](TEAM.md) and [AI instructions](../AGENTS.md).

## Staff workflows

- **Inquiry:** submit the public contact form with processing consent. Staff opens CRM, checks history, assigns owner, changes status and adds notes. Record a response only when a person actually responds. Optional Resend/Twilio automation is implemented but stays off until a verified sender, consent and event switches are configured. CSV is admin-only and includes personal data; store it securely and delete it when no longer needed.
- **Field:** log in with MFA while online, open the field app to cache its shell/reference data, then capture records. Use GPS only when appropriate; choose unavailable with reason otherwise. Record consent for every person shown and the consenting adult/guardian. Wait for the visible local-save receipt before leaving. The queue is on that browser/device and not a backup; do not clear site data while work is pending.
- **Sync:** reconnect and use Sync. An expired session requires online login; keep the queue on the same device/account. Repeat retries do not create another database record. Leave pending records until photos are acknowledged. Another account's queue is not submitted. Conflicting payloads stay retained for staff comparison. Review → Sync conflicts provides the implemented comparison and resolution flow.
- **Review:** inspect notes, metrics, consent and completed photos under Field review. Approve only verified records. Approved active initiative data enters public totals; rejecting it removes those totals. If a version is stale, reload and review the current record.
- **Withdrawal:** withdraw the person's consent from entry detail. Public media endpoint immediately denies linked photos. Do not promise deletion from screenshots, external caches or backups; agree the retention/purge process with the client. Do not republish a withdrawn photo.

## Login recovery

No default passwords or MFA bypass exists. An authorized operator can create an additional admin with `npm run staff:create` using a private database connection. If an individual loses their authenticator, verify identity with the client administrator, revoke their active access/sessions, and use a reviewed database operation to reset enrollment before restoring access. There is no self-service recovery UI yet. Do not expose database access or weaken MFA for a demo. Retain the MFA encryption key securely; losing it makes existing encrypted MFA secrets unreadable and requires reenrollment.

## Deploy and diagnose

Follow [AWS.md](AWS.md). Package the exact reviewed commit, record EB application version/commit, deploy and smoke-test HTTPS plus core flow. `/healthz` checks the process; `/readyz` checks database reachability. A red ready check commonly means private network, runtime role/password, TLS CA or migrations. Check metadata/status logs without logging bodies or secrets. A media failure may mean bucket IAM or revoked consent; do not make the bucket public to fix it.

For rollback, redeploy the previous known-good EB version after checking migration compatibility. Do not blindly roll back the database; additive migrations and reviewed forward fixes are safer for shared data. Before destructive schema changes, take/verify a snapshot and agree restoration/rollback procedures.

## Backup and restore

[Database backup and restore](DATABASE-RECOVERY.md) covers operating the in-app recovery page, its one-time AWS setup and production incident decisions.

RDS configuration has one-day automated backup retention (the account's free-plan limit), encrypted storage, deletion protection and snapshot-on-stack-removal. S3 has versioning. These are not a tested restore. Restore RDS to a **separate** instance/subnet group, validate table counts and a sample core flow privately, verify required S3 versions/consent state, then remove only the temporary restore resources after approval. Keep secret/key recovery separate from database backups. Document recovery time and data loss interval based on the actual exercise. Longer backup retention requires an explicitly approved account-plan change.

### RDS recovery rehearsal

1. Confirm budget headroom and arrange cleanup with an operator who can remove the temporary instance. In RDS (Ohio), record the source's backup retention, latest restorable time and the time you intend to recover to. Use **Actions → Restore to point in time** for the automated-backup rehearsal.
2. Give the target a unique `srca-restore-*` identifier. Use a private subnet group, no public access, an approved security group for the operator tunnel, and a budgeted Single-AZ instance and storage configuration. Review encryption, parameter group and storage autoscaling before submission. Leave the production Beanstalk connection on its current endpoint. [AWS point-in-time restore instructions](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html)
3. Time the interval from submitting the restore until the instance is available. Connect to the **target** over the approved private tunnel with TLS verification. Compare the dated migration list and counts in `contacts`, `inquiries`, `field_entries` and `entry_assets` with expectations for the selected restore point. Compare counts and state only in the team evidence. Production may have changed since that point.
4. Run the matching application release privately against the recovered endpoint and verify `/readyz` and an approved read-only staff or public workflow. Keep outbound integrations disabled for the rehearsal. Verify referenced photos and consent separately against the approved S3 version or read-only evidence. Record the selected restore time, elapsed time until verification, observed data gap and checks that passed.
5. Close the tunnel and have the authorized operator remove the **temporary target** under the agreed cleanup plan. Verify that the production instance, Beanstalk configuration and production backups remain intact. Record cleanup and any residual storage charges.

## Handoff and cost cleanup

Give client-approved operators repository access, setup instructions, schema/ERD/workbook, final environment inventory, retention/privacy decisions, provider ownership, billing expectations and known gaps. Share credentials only through an approved secret channel. Review AWS spend daily during the project. Stopping a database or app alone does not remove ALB, EBS, IPv4, S3, snapshots or secrets charges. Before deleting resources, preserve required data and obtain explicit approval for the exact new project resources; never delete the existing course lab. Template retention/deletion protection deliberately prevents a silent full teardown.

## Interrupted uploads and sync conflicts

- **Interrupted photo uploads:** these continue on their own. The field app sends photos in 256 KB pieces and asks the server how much it already has before continuing (`GET/PATCH /api/field/entries/:entry/photos/:photo/upload` with `Upload-Offset`/`Upload-Length`). Saved entries show "N% uploaded, will continue" until done. Partial bytes live in `photo_uploads` and are deleted when the photo is stored, or when its entry is removed.
- **Sync conflicts:** open **Review → Sync conflicts**. Each conflict compares the server's version with the phone's, with differing rows highlighted. Choose:
  - **Keep the current version:** the entry stays as it is.
  - **Use the field version:** the entry takes the phone's values and any new photos and consents, and goes back to **review**, so it leaves public results until it's approved again.

  Either way, the other version is kept in the conflict record and the decision is audited. The phone learns the decision on its next sync: it stops resending, or uploads its photos if its version won.

### Integrated team release migrations

Back up production first. Run only pending incremental migrations 202612010008_site_photos, 202612010009_resumable_uploads_and_conflicts, 202612010010_role_deletion as srca_migrators, then deploy this matching application. Verify existing row counts/assignments, runtime CRUD on photo_uploads and no access to migration metadata. SQL export is for empty databases only. Do not apply PR #24 old stories/privacy migration files; migration 006 already preserves that data in the established content workflow. Use a forward fix or a deliberate matching database/application restore if recovery is required.

Admins can review Delete role under Roles & access. Deletion requires the role name and confirmation; choose replacement access for assigned staff. Deleted roles can be restored, but previous assignments and revoked invitations are not revived. No automatic role cleanup occurs.
