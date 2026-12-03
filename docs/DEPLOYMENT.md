# Shared AWS environment

Deployment date: 2026-11-30. Owner authorization: use AWS credits with a $35 first-week budget; no paid-plan upgrade. Region: Ohio (`us-east-2`). The application foundation is an integration/demo starting point; the requirements checklist still applies.

## Inventory

| Item | Value |
|---|---|
| Public hostname | https://srca.3-06.is404.net |
| Application / environment | `srca-intex` / `srca-intex-web` |
| Environment ID | `e-wmut2e9bjw` |
| EB hostname | `srca-intex-306.us-east-2.elasticbeanstalk.com` |
| Deployed application version / source commit | `team-five-22668c1-20261202` / `22668c16d9bf092035424ebb778c940ffe84cb1d` (December 2 update; latest verification below) |
| Platform | Node 24 on AL2023, 6.12.4 |
| Infrastructure stack | `srca-intex-core` |
| VPC | `10.20.0.0/16`; two public and two private subnets, no NAT |
| App capacity | One `t3.micro`, min/max 1, 8-GB gp3, standard CPU credits, IMDSv2 required |
| Database | `srca-intex-core-database-pabofhkbdvvi`, PostgreSQL 18.3, `db.t4g.micro`, encrypted 20-GB gp3, Single-AZ, private |
| DB backup retention | One day, daily automated backups; longer retention was rejected by the account free plan |
| Runtime DB user | `srca_app`, separate from migration owner `srca_owner` |
| Runtime roles | `srca-eb-service` and `srca-eb-app` instance profile |
| Private photo bucket | `srca-intex-core-photos-vbu38zb3xlqc`, public access blocked, versioning enabled |
| Initial staff credential | Secrets Manager secret named `srca-intex/initial-admin`; never copy its value into the repository |

Get exact subnet/security-group/bucket/secret ARNs from the CloudFormation outputs. Runtime access is limited to its three application secrets and project S3 bucket, plus AWS's standard EB web-tier/SSM policies. The runtime profile cannot retrieve the owner password or initial staff credential. Migrations were applied through an SSM port-forwarding tunnel with RDS TLS certificate validation; RDS has no public endpoint.

## Cost controls

AWS budget `srca-first-week-35-usd` has a $35 gross-cost limit and email alerts to the owner at 50%, 80% and 100%. It excludes credits/refunds when measuring costs and covers the **whole account**, including existing lab usage. Its reporting window includes the first deployment week through December 7. This is conservative while project cost-allocation tags become available. A budget notification is not an automatic hard stop; inspect actual and forecast spend in Billing. Do not add capacity or paid services without approval.

Min/max app capacity is fixed at one; there is no NAT gateway, Multi-AZ DB, storage autoscaling, paid AI, email provider, or paid account upgrade. The original planning envelope is $20–35/week before credits; actual low-traffic infrastructure should be lower. Existing lab costs are separate resources but contribute to the account budget.

## DNS and initial access

The professor portal contains a `srca` CNAME to the EB hostname and a separate ACM validation CNAME. Keep the validation record so certificate renewal can work. Both were verified through public DNS.

Nick's initial staff email is `nickwhite0918@gmail.com`. Retrieve the generated password privately from the named Secrets Manager secret, sign in at `/login`, and enroll an authenticator. There is no shared default password or MFA bypass. Create additional staff through the operator CLI; the complete staff-management UI is still a future feature. Never paste passwords or authenticator QR codes into issues, AI chats, screenshots or documents.

## Verification state

- CloudFormation core stack: CREATE_COMPLETE.
- App health: Green; live `/readyz` returned 200 after schema and runtime-role bootstrap.
- Public DNS CNAMEs: verified.
- Instance security group: only project AppSecurityGroup; no direct public app/SSH ingress; IMDSv2 required.
- Initial staff admin: created, awaiting owner authenticator enrollment.
- ACM certificate: ISSUED with DNS validation SUCCESS. ALB serves HTTPS on 443 with a TLS 1.2/1.3 policy; port 80 redirects to the canonical HTTPS host. HTTPS homepage and `/readyz` returned 200; HTTP returned 301. ALB spans two availability zones.
- Live smoke test passed: anonymous staff access denied, inquiry persisted to CRM, password then MFA, field UUID retry receipt, private S3 photo upload, approval publication, consent withdrawal revocation and result exclusion.
- Synthetic verification contact is labeled and Closed. Its field record is Rejected, the synthetic staff account is inactive, and public counters returned to zero. These retained private fixtures/audit events are not client impact or real inquiries.
- The deployment-only SSM database tunnel was closed after verification; no permanent public database or SSH access was opened.
- Physical Android offline test, slow-3G timing, full accessibility, backup restore and final client content: pending course/team work.

## CRM deployment — November 30, 2026

Owner explicitly authorized merging and deploying [CRM PR #4](https://github.com/NickWhite0918/srca-intex-2026/pull/4). The merged application source is `e89dd7fd84353ea4c8ef5a32a5b7580b613dcebe`, deployed as `crm-e89dd7f-20261130`. The uploaded bundle SHA-256 is `023ad9ef71c04909f7cb4cd51408fddb17567940c4869ab5bf5affca6e607b43`. It was downloaded again from the EB application-version source and matched before migration/deployment. AWS console upload used source key `1796084794538-srca-crm-e89dd7f.zip` in the existing EB source bucket.

Before migrating, RDS snapshot `srca-pre-crm-e89dd7f-20261130` reached **available**. This is a pre-change backup, not evidence of a tested restore. Apply only incremental migration `202611300002_crm.js` to an existing environment; never run the generated create-schema SQL over shared data.

The migration ran once as `srca_owner` through an SSM port-forward with verified RDS TLS. Knex applied exactly that one new migration. All existing table row counts were preserved. Runtime SELECT/INSERT/UPDATE/DELETE privileges on `contact_people` were verified; the runtime role still cannot read migration metadata. The deployment-only tunnel was terminated afterward.

After deployment, EB reported **Ready / Green / Ok** with the new version. HTTPS homepage, `/readyz`, `/login` and `/assets/crm.js` returned 200. Signed-out `/admin/contacts` and `/field/` redirected to sign-in. EC2 CPU credits remain **standard**. The existing capacity, private database and lab resources were preserved.

Scope of evidence: the 15 integration groups, desktop Chromium and iPhone WebKit emulation, conflict/failure paths and CRM Lighthouse accessibility score of 100 passed before merge in the dedicated test database/CI. This deployment check confirms the shared migration, runtime grants, readiness, static asset and authentication boundary. A fresh signed-in live CRM walkthrough and physical-phone acceptance still need the team's sign-in; the agent did not retrieve the owner's login credential or bypass MFA. Do not describe those remaining checks as completed.

Demo: sign in with MFA, open [CRM](https://srca.3-06.is404.net/admin/contacts), create a clearly labeled test contact, move it using drag or “Move to…”, add a supporting person/note, refresh, compare Board/Table filters, then archive/restore. Only admins can export CSV or reach permanent deletion. Keep CRM Trello cards in Review / QA until acceptance evidence is attached. Email automation, AI drafts and overdue flags remain separate work.

Keep the additive migration when rolling an application version back; do not run its destructive down migration on shared data. Use the backup/forward-fix runbook if recovery is required.

## Public content deployment — November 30, 2026

[Jackson's public-content PR #6](https://github.com/NickWhite0918/srca-intex-2026/pull/6) was reviewed and merged as `36e9f190ce39b514dba8aba92b381f5d379deced`. The existing environment now runs `public-36e9f19-20261130`, using `srca/public-36e9f19-20261130.zip` in the existing EB source bucket. The 931,011-byte bundle SHA-256 is `6e593b282cb54ddbf8930d05d99e435109f87839cdfd88b14f3c456971bd282c`; bytes downloaded from S3 matched before creating the processed application version. Its tree matches the tested PR head including the field-shell cache bump. No database migrations, dependencies, capacity or access changes were needed.

The update adds public content, team branding, photos with source/license credits, donor-inquiry prefilling, and an island map showing only approved project results at public initiative coordinates. The gift selector does not process payments. The field service-worker shell cache advances to v2 so installed clients receive the shared CSS update; IndexedDB records and upload queues are untouched.

Verification: static checks and all 15 integration groups passed against isolated PostgreSQL 18.6. Signed-in CRM flows passed in Chromium desktop and iPhone WebKit emulation under the new shared palette, including failed/stale moves, persistence, related people and archive/reopen/delete. Public-page navigation, responsive widths, keyboard map details/filtering and donor handoff passed in both profiles. Lighthouse accessibility scored 100 on Home and the authenticated CRM. GitHub CI passed at the final PR head.

After deployment, AWS reported Ready / Green / Ok on the existing instance, with CPU credits still standard. Live HTTPS readiness, public pages, Home/CRM JavaScript and field worker returned 200; HTTP returned an ALB 301 to HTTPS; signed-out CRM and field pages redirected to sign-in. The actual live home map opened Honiara details and the monthly USD100 selector populated the donor inquiry. No real inquiry or payment was submitted during this deployment check.

Physical-phone/offline acceptance, measured slow-3G performance, client content/brand approval and a fresh signed-in live CRM walkthrough remain team QA. The new content does not change those evidence boundaries. The earlier `crm-e89dd7f-20261130` application version remains available for application rollback; keep the existing additive database migration. Trello was not opened or changed at Nick's request. Pending Tanner cross-account access and PR #7 remain separate.

## Updating the shared environment

Merge reviewed changes to main after CI passes. Package the exact source commit with `npm run package:aws`, upload under a new `srca/` source-bucket key, create a unique EB application version and deploy that version to `srca-intex-web`. Run migrations once as an authorized operator through SSM, before or after deployment as dictated by backward compatibility. Never run integration tests against this database.

After each deployment check health, HTTPS, a real core flow and CPU-credit mode. EB updates can replace listener defaults; retain the application HTTPS redirect and verify the ALB's port-80 redirect after changes. Keep runtime secrets as EB secret references, not ordinary environment plaintext. Record the new source commit/application version here.

## Failed initial attempt

`srca-intex-foundation` is the rolled-back first attempt, rejected for seven-day RDS retention. It did not create a live database. CloudFormation retained an **empty private bucket**, `srca-intex-foundation-photos-g5rtlmfhfwzu`, because the template intentionally retains S3 data. The failed stack and empty bucket are outside the live app and contain no client data; preserve this history until the owner approves exact cleanup. Existing `cougarcalc` lab resources were not changed.


## Initial direct-user provisioning — November 30, 2026 (superseded)

Nick approved scoped deployment and database structure access for Jackson, Tye and Tanner. IAM users srca-jackson, srca-tye and srca-tanner belong only to srca-team-operators with the approved SrcaDeploymentAndMigrations inline policy. MFA is required for project actions; no long-term AWS keys were created. Initial console password setup remains private administrator work.

The 19 public tables and owned sequences were transferred transactionally to NOLOGIN role srca_migrators. Personal database logins srca_jackson, srca_tye and srca_tanner can explicitly SET ROLE to that group; they are not members of the RDS administrator role srca_owner. Use PGOPTIONS='-c role=srca_migrators' for all team migration connections. Default runtime grants are configured for future objects created by the migration group. Knex metadata remains inaccessible to the runtime role.

Snapshot srca-pre-team-access-20261130 was available before grants. Existing application row counts and runtime read access were preserved. Each actual personal RDS login and migration-role selection was verified through TLS-validated SSM; the temporary tunnel was closed. The applied IAM policies passed principal simulations for project deployment, denied unrelated changes, own-secret scope and MFA enforcement. HTTPS homepage and /readyz remained 200 after the change. Actual teammate console/MFA and deployment acceptance are pending. See [operator instructions](OPERATORS.md) for the exact workflow and handoff/revocation process.

## Access correction — Tanner only

Nick clarified that Tanner alone should use his existing AWS account. The agent had incorrectly created direct users in this account. All three direct IAM users now have BlockUnusedDirectAccess deny-all policies and were removed from the project group; any active access keys or direct-user SSM sessions were disabled/ended. Password creation is cancelled. IAM users/secrets were retained, not permanently deleted.

Database roles srca_jackson and srca_tye are NOLOGIN and no longer migration-role members. Tanner's srca_tanner login remains prepared for cross-account use; all 19 public tables stay owned by srca_migrators and runtime grants remain valid. The correction was verified from role metadata and runtime queries; live /readyz returned 200. The private operator tunnel was closed. At this correction stage, Tanner's external Account/Arn were still pending and no cross-account role existed. That state is superseded by the Tanner role grant below. See OPERATORS.md for current scope; the preceding initial-provisioning section is historical evidence.


## Tanner cross-account role granted — November 30, 2026

After Nick's action-time approval, role `srca-tanner-operator` was created in account `024505387065` with role ID `AROAQLNFCRA4W7RKQUJZW` and maximum session duration 3,600 seconds. Trust binds only Tanner's confirmed `arn:aws:iam::859142233241:user/student-admin`, the supplied immutable user ID and MFA. The `SrcaTannerOperator` inline policy grants the approved SRCA deployment, private database tunnel, own database-secret and backup scope. No managed policies are attached.

The saved trust and permissions were read back and matched the approved files. AWS Access Analyzer validation returned no findings for all three prepared policy documents; eight allow/deny simulations passed before application. No application version, capacity, database rows, table definitions, user passwords or MFA devices were changed by this final role grant. Direct IAM users remain blocked.

Tanner's successful source-account role switch, database connection and deployment remain pending his acceptance. His source user also needs AssumeRole permission, and must sign in with MFA. See [OPERATORS.md](OPERATORS.md) for the ready-to-send sign-in link, source-account permission template, private connection and deployment workflow.


## Public-page refinements deployed — December 1, 2026

[Jackson's PR #9](https://github.com/NickWhite0918/srca-intex-2026/pull/9) was merged and deployed from `3a353204d3b66ba4caf4969572b4c8cd7857d167` as **public-3a35320-20261201**. Source: `srca/public-3a35320-20261201.zip` in the existing EB source bucket; 2,273,160 bytes; SHA-256 `e24c0ad788d388eacf85c287d6c21377c063901a5f20ea9f0c182f1a99e5a302`. The uploaded bytes were downloaded from S3 and matched before deployment. No database migration, dependency, capacity or IAM change was needed.

This release adds SRCA photos, Our Work storytelling, the dedicated interactive Impact page, Get Involved paths, improved inquiry validation/retention and current favicons. Nick explicitly confirmed the supplied photos are cleared for public website use, including identifiable people/children. The field shell advances to v3 and retains IndexedDB queues. Integration review removed a duplicate form helper and contained animated WASH cards after an iPhone overflow failure.

Existing evidence was reused at Nick's request: 16 integration groups, signed-in desktop/iPhone WebKit CRM checks, public-page/map/form/no-JS flows and desktop offline photo save/reload/sync without duplicates. CRM/Home/Impact/Contact accessibility scored 100; Our Work scored 96. The last icon-filename follow-up was included without another full test cycle. Physical-phone acceptance and measured slow-3G timing remain separate. The funding-source wording discrepancy between client materials still needs client clarification.

Live release verification: AWS Ready / Green / Ok on the existing instance, CPU credits standard; readiness, public pages, current icons and v3 worker returned 200. HTTP redirected to HTTPS; signed-out CRM and field pages redirected to login. The deployed Impact map opened Honiara details in the browser. No real inquiry was submitted. The preceding public-36e9f19-20261130 application version remains available for rollback. Trello was untouched.


## Business pitches deployed — December 1, 2026

[Jackson's PR #10](https://github.com/NickWhite0918/srca-intex-2026/pull/10) was retargeted to main after PR #9, merged as `a21ce9515907a36406c5a16b4856139f60e9ba28`, and deployed as **pitches-a21ce95-20261201**. Source key: `srca/pitches-a21ce95-20261201.zip` in the existing EB source bucket. The 2,509,998-byte source ZIP was downloaded again from S3 and matched SHA-256 `0f4ce0c987ca08243b8dc174330dfe50da75cf0fbc333986041c8f11421e076e` before use.

Snapshot `srca-pre-pitches-a21ce95-20261201` reached **available** before migration. Using a deployment-only SSM tunnel and verified RDS TLS, the operator applied exactly `202612010001_business_pitches.js` with `PGOPTIONS=-c role=srca_migrators`. Existing row counts in the 15 durable application tables were unchanged; sessions and rate-limit counters were excluded as transient. The new table owner is `srca_migrators`; app SELECT/INSERT/UPDATE/DELETE grants and an app-role read were verified. The app still cannot read Knex metadata. The tunnel was closed, and no passwords or personal records were logged.

The release reached AWS Ready / Green / Ok on the existing instance with standard CPU credits. Live readiness, Businesses, the public pitch form, pitch JavaScript and banner returned 200; anonymous staff-pitch access redirected to login, and HTTP redirected to HTTPS. The actual public form rendered in the browser. No live pitch was submitted, no full test suite was rerun, and no fresh signed-in staff or physical-phone acceptance is claimed. Existing PR CI was green (17 integration groups reported by the PR). Nick explicitly requested reusing that evidence for speed.

The generated SQL export and [business-pitch data dictionary](BUSINESS-PITCHES.md) now include the new table. No dependency or infrastructure-capacity change was needed. Application rollback can use `public-3a35320-20261201`; retain the additive table and do not run its destructive down migration. Trello was untouched.


## Manage Staff deployed — December 1, 2026

[PR #14](https://github.com/NickWhite0918/srca-intex-2026/pull/14) was merged as `0f15941b8400d49c8bd8d8210171701cff7ade51`. Its Git tree exactly matches feature commit `76f2d71454b10f351a704c1b329d3635c072d24a`, packaged and deployed as **staff-76f2d71-20261201**. Source key: `srca/staff-76f2d71-20261201.zip` in the existing EB bucket; 2,520,588 bytes; SHA-256 `bf65b9e71bff6facf11fe9c02be0ab9e50f35e3488b9495d9d627ec7cae8b69b`. The uploaded S3 bytes matched before use.

Snapshot `srca-pre-staff-76f2d71-20261201` reached available before applying exactly `202612010002_staff_invitations.js`. The deployment-only SSM tunnel used verified RDS TLS and `PGOPTIONS=-c role=srca_migrators`. Counts in all 16 existing durable application tables were preserved. The new invitation table belongs to srca_migrators; runtime CRUD and an app-role read were verified, while Knex metadata remains inaccessible. The temporary tunnel was closed. Existing passwords, MFA and relationships were retained.

AWS reported **Ready / Green / Ok** on the existing environment. Live readiness, invitation entry page, staff stylesheet and invitation script returned 200. Signed-out Manage staff redirected to login in the actual browser. No production invitation, password, MFA enrollment or role change was created for verification. Admins can now open `/admin/staff`; recipients set their own password and MFA from a one-time 48-hour link. Delivery is **copy/share**, not automatic email. See [STAFF.md](STAFF.md).

Nick requested finishing without further broad testing. Reused the completed five local staff integration groups, four existing auth/CSRF/permission groups and desktop/iPhone WebKit account flows (Manage staff accessibility 100). GitHub syntax, integration tests and dependency audit had passed; its browser-install step was still running at merge. No repeated suite or physical-device acceptance is claimed. No dependency, capacity, mail-provider or IAM change was needed. Rollback application version: `pitches-a21ce95-20261201`; retain the additive schema instead of down-migrating. Trello was untouched.

## Integrated team release — December 1, 2026 (Mountain time)

PR #26 integrates teammate #20/#21/#22/#24 with capability guards and recoverable non-Admin role deletion. Migration snapshot srca-pre-teamroles-202612020107 reached available; exactly migrations 008_site_photos, 009_resumable_uploads_and_conflicts and 010_role_deletion completed as srca_migrators. All 26 existing durable table counts, staff role/status/version assignments, lead ownership and Slack connection flags were preserved; new photo_uploads owner/runtime CRUD and protected Admin trigger were verified. The deployment-only tunnel was closed.

The final matching release is teamroles-fieldv8-20261202. Field shell v8 aligns app, queue and UI cache URLs, incorporating the teammate branch updates made during integration. IndexedDB records remain intact. No roles or real staff assignments were changed by the release. Private Slack invitation remains an owner-approved setup step; only crm.contact staff receive its guidance. Source/health/package evidence is recorded in PR #26. Prefer a forward fix or deliberately restore the matching snapshot and application; do not down-migrate the authorization model.


## Combined team release — December 1, 2026 (Mountain time)

[Integration PR #36](https://github.com/NickWhite0918/srca-intex-2026/pull/36) merged all nine then-open updates (#27–#35), excluding Tye’s separate UI/logo work. Main commit `0d1a721b269cd16e0381d8ebebe620d36ad02d4e`, tree `6e302538e852f073290ff9d0a4484806f2d8570b`, is deployed as **teamrelease-0d1a721-20261202**. Source key `srca/teamrelease-0d1a721-20261202.zip` in the existing EB source bucket; 2,902,386 bytes; SHA-256 `b70e38d1d217fa99208b40834c1614eb385d7eea2527a66fc7e375dbdbc70cf7`. CloudShell upload and S3 readback matched the local bundle.

Snapshot `srca-pre-teamrelease-20261202060258` reached **available** before applying exactly migrations 011_content_key_per_kind, 012_donation_designation and 013_staff_password_resets. The deployment-only SSM tunnel used verified RDS TLS and `srca_owner` with `SET ROLE srca_migrators`; it was closed afterward. Counts in 26 existing durable tables did not decrease. Staff roles/status/session versions/personal permissions and contact ownership/archive metadata were unchanged. The new password-reset table belongs to `srca_migrators` with all expected runtime CRUD grants. Generated SQL and ERD reflect 30 tables and 51 foreign keys. No database replacement, real password reset, invitation, role reassignment or additional AWS access grant occurred.

The release combines the permission-aware admin sections with Jackson’s scoped Overview, private password-recovery links, sponsorship designations, foundation filing references, editable consent wording, field offline/photo-key fixes, and compression. Header, dashboard, staff-page, appended-test and schema-export conflicts were reconciled. The obsolete combined-content test now opens the Photos tab.

Focused checks at Nick’s request: 8 navigation/access groups and 6 selected integration groups passed on isolated `srca_teamrelease_test`; JavaScript syntax, 69 EJS templates and whitespace checks passed. Prior desktop/iPhone WebKit navigation evidence was reused. Full suites and physical-device acceptance were not rerun manually. Live AWS reported **Ready / Green** on the matching release with standard CPU credits. HTTPS readiness, Home, Get involved, the password-recovery entry page and v9 field worker returned 200; signed-out `/admin` redirected to login. Actual signed-in Overview, CRM tabs and Team & access tabs opened successfully. No live inquiry, payment or staff mutation was used for verification.

Previous application version **teamroles-fieldv8-20261202** and the pre-release snapshot are retained. These migrations are additive except for replacing content-key uniqueness with `(kind,key)`; prefer a forward fix or deliberate recovery, not destructive down migrations. Existing capacity and runtime secret references are unchanged. Tanner’s documentation now accurately records his already-applied expansion, which Nick explicitly chose to retain. Trello was untouched.


## Compact working pages deployed — December 2, 2026

[PR #38](https://github.com/NickWhite0918/srca-intex-2026/pull/38) replaces the previous navigation-only grouping with compact working pages. Merged code commit `da76cd3372002751677205b07d05b7a304409077` (tree `692486bcfd9e80838562f66b5e4e3dbaa608b911`) is deployed as **compact-da76cd3-20261202**. Source key: `srca/compact-da76cd3-20261202.zip` in the existing EB source bucket; 2,907,737 bytes; SHA-256 `debf8cc00cb48724b030aeb2e9d2821daa890e986eb81a63272e2578183ddaed`. CloudShell upload and S3 readback matched the local bundle and GitHub's merged tree matched the staged source.

Snapshot `srca-pre-compact-20261202074046` reached **available** before exactly `202612020001_donation_leads.js` was applied using verified RDS TLS and `srca_owner` with `SET ROLE srca_migrators`. All 27 durable table counts were preserved, existing staff access and lead ownership/stages were unchanged, and no donations remained unlinked. There were no historical orphan gifts requiring new leads in this live database. The migration makes primary email nullable for donors without an email while retaining normalization/uniqueness for present emails. The deployment-only SSM tunnel was closed. No test records, live invitations, messages, role changes, credentials or infrastructure-capacity changes were introduced.

Donor & Partners now contains board/list views, donor filters, giving summaries, collapsible transactions and compact editable message templates. Review combines field entries and sync conflicts; Field app and Business pitches stay separate. Site content uses one selectable table. Team has compact role columns, invitation dialogs, expandable roles and permission-gated Slack links. Guide & settings holds operating help, handoff, connections and Slack-delivery troubleshooting. Public pages and capability definitions are unchanged. See [ADMIN-NAVIGATION.md](ADMIN-NAVIGATION.md) for routes, preserved permissions and the review path.

Focused local checks passed on isolated `srca_compact_test`: syntax, 69 EJS templates, 10 navigation/access groups, nine selected integration groups (including schema export and Stripe donations), plus signed-in Chromium desktop and iPhone WebKit selector/dialog/role-preview flows. GitHub syntax, full npm tests and dependency audit passed; browser-install/browser workflow steps were still pending at release verification. Full suites were not repeated manually; physical-phone acceptance and current Lighthouse scoring are not claimed.

At 07:46 UTC, AWS reported **Ready / Green / Ok** on the matching release, with standard CPU credits. HTTPS readiness, Home, the new workspace script and unchanged v9 field worker returned 200; signed-out admin access went to login. Actual signed-in Donor & Partners, Review, Site content's photo selector, Team's unsent invitation dialog and Guide & settings opened successfully. The signed-in tab remains on Donor & Partners for Nick's review.

Application rollback version: **teamrelease-0d1a721-20261202**. Retain the migration when rolling back the application; do not force NOT NULL or delete unidentified donor leads. Prefer a forward correction or deliberate recovery from the matching backup. Technical recovery procedure remains in [AWS.md](AWS.md). No unrelated teammate branches or Tye's separate UI/logo work were merged, and Trello was untouched.


## Direct text editing deployed — December 2, 2026

[PR #40](https://github.com/NickWhite0918/srca-intex-2026/pull/40) is deployed from merged commit `79fbe0a5aea11e3c234987afce5d3d1b24f13e8d`, tree `8e2ae32ad043d2ac887ddd4cbeae963117afd652`, as **inline-79fbe0a-20261202**. Source key `srca/inline-79fbe0a-20261202.zip` in the existing EB source bucket; 2,928,377 bytes; SHA-256 `0b3747546fc1cdc9fb6f43e43a71829591ae0bf8898f54165bbd32b7e8fdb2a9`. CloudShell upload and S3 readback matched the local bundle. No database migration, dependency, infrastructure or IAM change was needed.

Public content and Admin interface wording now support direct click-to-edit, field-level drafts, publication and history through the existing content services. Admin wording remains Admin-only; public editing retains existing content permissions. Business records retain their forms. See [CONTENT.md](CONTENT.md) for operation and maintenance.

At 18:01 UTC, AWS reported **Ready / Green / Ok** on the matching release, with standard CPU credits. HTTPS readiness, Home, current edit-mode JavaScript and unchanged v9 field worker returned 200. Anonymous admin access redirected to login; the inline API rejected anonymous access with 401. The actual public Home rendered without editor controls or editable bindings. The staff website session expired, so no fresh signed-in live editor acceptance is claimed. Reused the completed local syntax/template checks, seven focused test groups and signed-in Chromium desktop/iPhone WebKit flows; no broad suite was repeated for deployment, and physical-device acceptance remains separate.

Application rollback version: **compact-da76cd3-20261202**. No production copy, business records, messages, role assignments or Trello cards were changed for verification. This follow-up records deployment only and does not require another rollout.


## Personal AI editor deployed — December 2, 2026

[PR #42](https://github.com/NickWhite0918/srca-intex-2026/pull/42) is merged as `558b46dd1f26db6722ee419028b0d38d49719a66`, tree `abc5c7449579054c365358facc5e8cf9c6fc4739`, and deployed as **ai-558b46d-20261202**. Source key `srca/ai-558b46d-20261202.zip` in the existing EB source bucket; 2,937,027 bytes; SHA-256 `4510ab590740813ad9a5120e3846322d153e9430a69c934cb88c0c52e486955b`. CloudShell upload and S3 readback matched. No migration, dependency, IAM or infrastructure change was required.

At 18:56 UTC, AWS reported **Ready / Green / Ok** on the matching version with standard CPU credits. Readiness, Home, updated edit-mode JavaScript and unchanged v9 field worker returned 200. Anonymous admin access redirected to login and the personal-AI accounts API returned 401; public HTML contained no editor panel. The refreshed browser sign-in page rendered without AI controls. The staff session was signed out, so no fresh signed-in live acceptance is claimed. No real API key, paid provider request, production wording/record mutation, message or Trello update was used for verification.

Reused nine focused local checks and signed-in desktop/iPhone WebKit feature flows with mocked providers. GitHub syntax, all 63 unit/integration tests and dependency audit passed; its broader CRM browser job timed out during navigation. Current main also had a browser-job timeout during sign-in. The broader browser job is not claimed as passing. Real provider/model/billing acceptance and physical-phone acceptance remain with the team. See [setup and billing limits](EDITOR-AI.md).

Rollback application version: **inline-79fbe0a-20261202**. ChatGPT subscription sharing remains pending hosted-app eligibility; this panel uses personal API keys. This documentation follow-up needs no rollout.


## AI error guidance deployed — December 2, 2026

PR #47 merged as d1229163600ebb8609467e7ae19a2b618026433a and deployed as **ai-errors-d122916-20261202**. Bundle key srca/ai-errors-d122916-20261202.zip, 2,933,877 bytes, SHA-256 c223bc652c5b5b92fbb959b55a1b80f6ed1f9e45d91d85e451f21269501c8f73. At 20:20 UTC, AWS reported Ready / Green / Ok; HTTPS readiness returned 200 and anonymous AI accounts returned 401. No migration, dependency, IAM or capacity change; no paid provider calls. The underlying cause of the reported API failure remains unknown until the user retries. Rollback version: ai-558b46d-20261202.


## AI code editor connected and deployed — December 2, 2026

[PR #49](https://github.com/NickWhite0918/srca-intex-2026/pull/49) and connection PR #53 are live from merge `1f0ceffda57e5a6af5e701e972fff9910ca62a4d` (tree `cd2913d8766e3f278210a84ef36fc56a90171035`) as **site-pr53-1f0ceffda5-1796248994**. Source key `srca/site-pr53-1f0ceffda5-1796248994.zip` in the existing EB bucket; 2,958,979 bytes; SHA-256 `c861709c382e9f450126488ce9ed7446cf18b5ddc2a9cc2479bb64bb6d12c66e`. [Approved deployment workflow](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/46971372178) completed successfully after correcting scoped Beanstalk dependencies. This release preserves Tanner’s merged PRs #45 and #50. No migration was pending/applied and no new capacity was created.

At 22:05 UTC AWS reported **Ready / Green** on this version, standard CPU credits and HTTPS readiness/Home/field worker returned 200. The deployed edit-mode asset returned 200 and anonymous code-status access returned 401. The actual signed-in staff panel opened Code, design & features and showed GitHub connected / AWS deployment enabled. A private process-only probe using the running application configuration successfully authenticated its GitHub client and read current main; no credentials were printed. Real App authentication, repository-scoped PR creation/merge/dispatch and main-only AWS OIDC were exercised without a paid model call. The setup PR was created through the App helper rather than through a paid model-generated proposal; real provider generation/billing and physical-phone acceptance remain for team QA. Reused PR #49’s passing CI and focused desktop/iPhone evidence; no broad suite was repeated for the deployment.

The owner stored the PEM privately; the web role reads only that signing-key secret, injected through EB environment secrets. The deployment role separately accesses the owner secret during private TLS migrations. The final scoped role and immutable OIDC subject are reproducible in `infra/site-deploy.yaml`; its SHA-256 matches the applied template (`5fd95f83f4974816946a41fe3e67c165c5a4eaab850795c6644d2bdf751d2f94`). No bucket-policy write grant was added. See [SITE-CHANGES.md](SITE-CHANGES.md) for permissions, limits and handoff.

Previous application version **ai-errors-d122916-20261202** is retained for operator recovery. No live wording, messages, invitations, role assignments or Trello cards were changed for acceptance. A follow-up limited to infra/documentation records the applied setup and requires no new application rollout.


## Five Jackson PRs deployed — December 2, 2026

Nick authorized merging only passing PRs **#44, #46, #51, #52 and #54**, with #46 before its dependent #54, while excluding Tye’s separate UI/logo work and leaving Trello unchanged. All five merged cleanly. Their combined source `22668c16d9bf092035424ebb778c940ffe84cb1d`, tree `c4e6356dceed263951180f83d21a8f301cba9ba6`, is live as **team-five-22668c1-20261202**. PR #48 (policy documents) and #55 (donor/university/reply features and its migration) remain outside this release. Tanner’s already-merged changes are preserved.

This adds authenticator-based self-service password recovery, usability/error handling, the documented accessibility corrections, overdue-inquiry flags/filtering, field sync progress and CRM inline errors. Favicon cache versioning uses the existing assets; this release contains no new logo image files. No migration or dependency change was introduced.

Source key `srca/team-five-22668c1-20261202.zip` in `elasticbeanstalk-us-east-2-024505387065`; 2,964,076 bytes; SHA-256 `9df18b065594f88a768f4159e888d889d82d40e8b0e3d296e1b63ddd60c0edef`. All 209 packaged files were checked against their exact GitHub tree blob hashes; S3 readback matched the bundle checksum. Changed JavaScript syntax and all 73 EJS templates compiled successfully. Reused the passing checks on the five unchanged PR heads; no broad test suite, production test data or current Lighthouse audit was repeated.

At 23:28 UTC AWS reported **Ready / Green / Ok** on the matching version with standard CPU credits. HTTPS readiness, Home, /login/forgot, the existing AI editor asset and v11 field worker returned 200; anonymous code-status access returned 401. Actual signed-in CRM board, overdue list filter and Review queue opened successfully, including the new Replies selector and Waiting column. No live password reset, inquiry, staff change, payment, field sync or message was performed for verification. Physical-phone sync/progress and full accessibility acceptance remain team QA.

Only the Beanstalk VersionLabel was updated. Configuration settings matched before/after activation, preserving current secret injection and other environment settings. The previous version **site-pr53-1f0ceffda5-1796248994** remains available for application rollback. No database snapshot/migration was necessary because the approved source changes no schema. This follow-up records the release and requires no further application rollout.


## Policies, donor updates and university workflows deployed — December 2, 2026

PRs [#48](https://github.com/NickWhite0918/srca-intex-2026/pull/48) and [#55](https://github.com/NickWhite0918/srca-intex-2026/pull/55), plus integration corrections [#58](https://github.com/NickWhite0918/srca-intex-2026/pull/58), are live from merge `f2cc796a99a5c001fb15b090bc67f9373d8b36c7`, tree `032849af2e12c96cfcb22c4639f5aaca78676ae2`, as **policies-university-f2cc796-20261202**. Tye's separate UI/logo branches were excluded; Trello was not changed.

The release adds draft policy/cookie notices, optional staff-reviewed AI first replies, approval-gated donor updates from approved field results, public university opportunities and staff application/rubric/milestone/report workflows. Integration fixes retain existing CRM owned/shared lead scope on university records and require explicit sharing consent for a reviewed, redacted summary before an AI reply request. Known identifiers, emails, phones and coordinates are redacted; staff must still review for details automatic redaction cannot identify. Policy approval, actual paid-provider acceptance, real grant disbursements and physical-phone acceptance remain separate.

Source bundle `srca/policies-university-f2cc796-20261202.zip` in the existing EB source bucket: 2,998,324 bytes; SHA-256 `f3f4579da581ef5883054ac01cf59b352ee48ebf8d2a2f7069a421e0d4d266d1`. All 226 packaged files matched exact GitHub blobs, S3 readback matched, changed JavaScript syntax passed and 83 EJS templates compiled. No dependency change.

Snapshot **srca-pre-lasttwo-20261202234805** reached available before migration **202612030001_donor_updates_university_board.js** ran through a private SSM tunnel with verified RDS TLS and `SET ROLE srca_migrators`. Legacy status preflight found zero incompatible values. All 58 existing durable table counts were preserved; staff access and lead ownership/stages/archive fields matched before/after. New donor-update tables have migration ownership and runtime CRUD grants verified. No pending migrations remained. The deployment-only tunnel closed afterward. This additive migration preserves existing tables and records; schema export and regenerated ERD (62 tables / 97 foreign keys) are in source.

Focused local integration checks passed against dedicated `srca_lasttwo_test`: policy routes, reviewed/redacted AI source sharing with a mocked provider, donor source approval/stale updates, and scoped university applications/scoring/milestones. The escaped-identifier/redaction unit check passed. Desktop Chromium and iPhone WebKit staff invitation/MFA/role/session flows passed; staff-page Lighthouse accessibility scored 100. Syntax and whitespace checks passed. Both [Foundation checks](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/46998284454) and [site proposal validation](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/46998284434) passed for the integration head; full suites were not repeated manually after deployment.

At 23:59 UTC AWS reported **Ready / Green / Ok** on the matching version with standard CPU credits. Readiness, Terms, Cookies, Privacy, public university board, editor asset and field worker returned 200; anonymous code-status API returned 401. Actual signed-in Donor & Partners, its existing synthetic contact/AI section, Donor updates and University projects opened successfully. No live records, staff invitations/passwords, provider requests, messages or payments were changed to verify this release. Only Beanstalk VersionLabel changed; full configuration hashes matched before/after, preserving existing secret injection.

Rollback application version: **team-five-22668c1-20261202**. Retain the additive schema for application rollback; do not run the down migration against populated university/donor tables. Prefer a forward correction; deliberate data recovery can use the recorded snapshot. This documentation follow-up requires no additional application rollout.


## Simplified admin, field and public pages — December 2, 2026

[PR #61](https://github.com/NickWhite0918/srca-intex-2026/pull/61) and check-alignment PRs #62/#64 are merged. Source `c387d0485bd4153c63fa8267ab8ab32a3fb909aa`, tree `c30a7f1c1239ce6d25cbe734ae0a1c081f817680`, is deployed as **simplify-c387d04-20261202**. The two follow-ups only update checks that referred to removed duplicate content or the old seven-tab menu; runtime files match the original PR #61 tree. No Tye UI/logo branches or unrelated teammate PRs were merged; Trello was untouched.

Overview keeps scoped attention/recent cards and drops weather, exchange-rate conditions and duplicate bottom links. Public staff navigation and admin navigation now share one permission-filtered partial. Review has a summary/status selector, and entry details hide numeric coordinates while retaining the map/location links and stored data. Field instructions distinguish project visits, service encounters and business snapshots; business reports offer business initiatives only. Staff must explain the hours/revenue period in the note. Offline shell v12 refreshes static assets without clearing queued IndexedDB data.

Nick approved five public tabs: Home, Our work, Impact, About and Get involved. Existing templates appear in selectable related views rather than being concatenated: Programs/Businesses, Map/results/Accountability, organization/Stories. Legacy and detail URLs stay available. About drops repeated program figures, pilots and the Home quotation. Publishing, consent checks and role/record access are retained.

Source key `srca/simplify-c387d04-20261202.zip` in the existing EB bucket; 2,998,574 bytes; SHA-256 `ddc9b9264c6897e63d6b2b8c98477fe05183e336ab84bc611f6eaac84c6f30ca`. All 228 packaged files matched exact GitHub blobs, S3 readback matched and 85 EJS templates compiled. Syntax, whitespace and two navigation permission checks passed; six affected integration groups passed against isolated `srca_simplify_test`, including first-load budgets and editable figures. Signed-in Chromium desktop/iPhone WebKit checks passed for shared menus, selectable public views, review layout and offline field saving/details. A queue-count assertion was changed to await the UI update after saving; no production queue bug was identified. Physical-phone acceptance remains separate.

At 01:31 UTC December 3 (December 2 in America/Denver), AWS reported **Ready / Green / Ok** with standard CPU credits. Readiness, Home, all three new public subviews, Field app and v12 service worker returned 200. Actual signed-in Overview, public Home staff navigation, Review, an existing entry and Field app account bootstrap opened successfully. No live entry was submitted or approved for verification. Configuration hashes matched before/after, including the previously connected Stripe sandbox secret references; Home retained its test-mode checkout notice.

No migration, dependency, IAM or capacity change. Only the Beanstalk VersionLabel changed. Rollback version: **policies-university-f2cc796-20261202**; retain current database/configuration when rolling back. This documentation follow-up needs no application rollout.

Both final GitHub workflows passed: [Foundation checks](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/47011857364) and [site proposal validation](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/47011857365).


## Four core roles and optional customer replies — December 2, 2026

[PR #75](https://github.com/NickWhite0918/srca-intex-2026/pull/75) is merged as `bb7696088463a040fecfb97f76559354af6b84fe`, tree `ec984db33fc186948711fae8adb18cfa404e5c98`, and deployed as **roles-messages-bb76960-20261202**. The release starts from accepted main, preserving the staff-account deletion and restore/QA documentation changes. No Tye UI/logo branch or Trello update was included.

Team promotes Admin, Manager, Relationship staff and Field worker; other existing/custom roles stay collapsed and available. The additive migration inserts Manager as an unassigned choice. Live before/after checks matched existing role definitions, staff roles/overrides/status/auth versions and lead ownership/stages. Admin retains its fixed bypass and database protection. No real staff assignment or permission was changed. New invitations require an explicit role choice; Manager’s edit-mode access includes the previously authorized AI code/deployment approval.

Donor & Partners has optional Resend email and Twilio SMS setup, organization event/channel switches and scoped per-lead pauses/consent/history. Both channels are **off** and no provider credentials are configured. Setup, verified sender/domain, Twilio Messaging Service/country/STOP handling and real-provider acceptance remain owner work. No email, SMS, live payment or customer test record was sent/created for this release. Customer drafts still work. See COMMUNICATIONS.md for sender setup, deduplication, caps, callback security, privacy and handoff.

Snapshot **srca-pre-automessages-20261203060747** reached available before exactly **202612030003_core_roles_customer_messages.js** ran using verified RDS TLS and SET ROLE srca_migrators through a private SSM tunnel. The prior staff-deletion migration was already applied. All 60 existing durable table counts were preserved. Existing role definitions, staff access and lead ownership/stages matched; Manager had zero assigned staff. Both sending switches were false and both credential fields null. Four new tables have migration ownership and runtime CRUD verified; no pending migrations remained. The tunnel closed afterward. SQL export and generated ERD (66 tables / 99 foreign keys in the repository schema) are updated.

Source key `srca/roles-messages-bb76960-20261202.zip` in the existing EB bucket: 3,013,621 bytes, SHA-256 `8e7a8f62ef72125eefa76be179621577f6c86243c0296529e3bc0fdea293324a`. All 236 packaged files matched exact GitHub blobs, S3 readback matched and all 90 EJS templates compiled. No dependency, IAM or capacity change. Only Beanstalk VersionLabel changed; configuration hashes matched before/after, preserving Stripe/GitHub/database/other existing settings.

Syntax/whitespace and two navigation permission checks passed. Seven affected integration groups passed on isolated srca_automessages2_test, including intake/Stripe/university regressions, role/assignment preservation, provider mocks, snapshots/idempotency, SMS consent/STOP/START and signed status callbacks, caps and lead scope. Focused signed-in Chromium desktop/iPhone WebKit role/invitation/setup-error/optional-consent flows passed. The original CI staff browser assumed the old default Viewer invitation role; its test now explicitly selects Viewer. That adjusted full staff browser passed locally on desktop and iPhone WebKit, including invitation/password/MFA, access changes, session revocation, disable and persistence; staff Lighthouse accessibility scored 100. [Site validation](https://github.com/NickWhite0918/srca-intex-2026/actions/runs/47047447594) passed. The initial Foundation run reached the outdated invitation expectation; this documentation/test follow-up corrects it without altering runtime source.

At 06:15 UTC December 3 (December 2 in America/Denver), AWS reported **Ready / Green / Ok** with standard CPU credits. Readiness, Home, Contact, Privacy and field worker returned 200; optional SMS consent and draft notice 2026-12-02-draft-4 appeared. Both unsigned Twilio callbacks returned 403, and Stripe sandbox labeling remained. The live website staff session had expired, so fresh signed-in live acceptance is not claimed; actual provider delivery/domain/number setup and physical-phone acceptance remain separate.

Application rollback version: **simplify-c387d04-20261202**. Retain the additive schema and existing encryption root/settings during application rollback. Disabling channels cancels pending replies; an in-flight request can finish. This documentation and invitation-check follow-up needs no further application rollout.

## Field activities and remembered personal phones — deployed

At 2026-12-03T08:01:31Z, the existing srca-intex-web environment completed release **site-pr79-72651b0c60-1796284666**, source **72651b0c60dead4d42437cc8e3cfae6a41228013** ([PR #78](https://github.com/NickWhite0918/srca-intex-2026/pull/78), [compatibility fixes #79](https://github.com/NickWhite0918/srca-intex-2026/pull/79)). The Node deployment runner reported Ready/Green, matching version, HTTPS readiness 200 and standard CPU credits.

The owner-authorized run used the JavaScript runner from merged source through the existing CloudShell access. Bundle SHA-256: **6b668f9a607bcc33a6babe29405be4cd4459552276ba32bad9e015c2524a88c0**; **3,306,946 bytes**. It verifies the GitHub main/approved PR and S3 upload readback. Available backup **srca-pre-site-pr79-72651b0c60-1796284666** preceded exactly two additive migrations: **202612030004_field_activities_devices** and **202612030005_staff_email_notices**. Previous application version: **roles-messages-bb76960-20261202**. An application rollback retains the additive schema; do not run destructive down migrations.

The first GitHub OIDC rollout (workflow 47060418446) stopped before migrations/app update: CloudTrail identified missing **rds:AddTagsToResource** on its own snapshot, required because RDS copies source database tags. No IAM permissions were expanded. Existing owner access completed this rollout. The missing tagging permission was subsequently resolved by the scoped December 3 update below; ordinary no-migration releases do not need that operation.

The two release-owned SSM sessions were checked and ended; active sessions targeting the app instance were empty afterward. The tooling follow-up explicitly terminates the captured remote session ID, as terminating only the local AWS CLI can leave the remote session active. The release record/cleanup follow-up changes deployment tooling and docs, without another application migration or runtime change.

Included teammate work: clean merges #60/#63/#69/#73/#74, plus JavaScript conversion #77. #68/#72 are integrated in #78; #66 staff notices are adapted to the chosen Resend outbox, without a second customer acknowledgment worker or SES grant. #67 is superseded by merged #70 recoverable staff deletion, preserving restoration and attribution. The original four overlapping PRs are closed with integration notes. Tye's separate UI/logo work and Trello are excluded. Existing staff roles, assignments and permissions were not rewritten.

The new form records activities and counts together, hides examples, and captures reporting month for business snapshots. Admin can register actual projects under Review → Projects available to field staff; deployment invents no real projects or operating businesses. Legacy receipts/review/consent/history remain. Remembered field access is opt-in for 30 days after password/MFA, with short admin sessions and current authorization checks. New staff-email switches default off; this release did not connect or enable any provider.

Evidence: six focused isolated-database groups passed, including Admin-only real-project setup; ten teammate polish cases and deployment/source-boundary checks passed locally. Final source validation passed all **110** unit/API cases. Foundation's broader CRM browser job timed out waiting for staff navigation after MFA; do not claim that full browser job passed. The focused desktop field walkthrough passed remembered field-only access, adaptive inputs, offline save/reopen and exactly-once sync. The initial iPhone WebKit run reached those functional assertions but reported a service-worker access-control warning during simulated offline; a clean full iPhone/physical-device acceptance is still pending. No production staff/lead/field test records, real provider messages or payments were created.

Live browser verification showed the unchecked 30-day checkbox on /login?next=field and all five activity choices, reporting month, Forget this phone and v14 assets on the deployed offline shell. Fresh signed-in live MFA/remembered-phone acceptance remains for the user; the browser staff session was signed out.

Demo: open the installed app, sign in with the remembered-phone checkbox, choose an activity and real project, save offline, reopen and reconnect. Confirm the report is pending Review exactly once. Admin/CRM still require the normal sign-in after its short session ends. See [FIELD-APP.md](FIELD-APP.md).

## Scoped deployment-backup tagging

The deployment role template now includes `rds:AddTagsToResource` only for `arn:aws:rds:us-east-2:024505387065:snapshot:srca-pre-site-*`, conditioned on `aws:RequestedRegion = us-east-2`. This lets RDS copy source database tags when the approved deployment runner creates its pre-migration backup. It does not grant tagging of the database, unrelated snapshots, or snapshots in another account/region. Existing trust and other permissions are preserved.

Apply the `srca-site-deploy` CloudFormation stack update with its existing OIDC parameter value; merging this template alone does not change AWS. No application rollout, database migration, or new backup is needed for this IAM-only update. AWS template validation and Access Analyzer policy error checks passed. Resource-specific simulation allowed the SRCA deployment snapshot and implicitly denied an unrelated snapshot, other region/account snapshots, and the source database.

## December 3 triage and polish release

PRs #81 (wording/layout), #82 (local inquiry triage) and #83 (scoped deployment backup tagging) are merged. CloudFormation change set `srca-backup-tags-20261203` reached `UPDATE_COMPLETE`; applied policy readback and principal simulation allow only SRCA `srca-pre-site-*` snapshots in Ohio and exclude unrelated snapshots.

The release follow-up scopes the triage accuracy totals and override links to the current staff member’s permitted contacts. It also adds guarded migration `202612030007_example_descriptions`, updating only the three exact starter IDs/slugs that still contain the old replacement instruction; client-edited descriptions are preserved. Starter records stay labeled as examples. Migration `202612030006_inquiry_triage` adds two tables. Run migrations after an available backup and before deploying the app that queries those tables. No seed/reset is needed.

Validation: JavaScript syntax passed; eight focused triage integration cases passed on dedicated `srca_triage_release_test`, including MFA pages, overrides, assignment, invalid input, advisory failure recovery and scoped report links/totals. SQL export and generated ERD are updated. The full suite was not repeated. Live release and provider-message acceptance are not claimed by this source-preparation record. Tye’s separate UI/logo branch and Trello remain excluded.
