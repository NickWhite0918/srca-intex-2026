# AWS deployment plan and costs

Nick approved launch on November 30, 2026, using credits and a **$35 first-week budget**. See [deployment record](DEPLOYMENT.md) for the actual environment and verification state. Existing class lab resources are separate and must remain untouched. Region: **Ohio (`us-east-2`)**. Hostname: **`srca.3-06.is404.net`**, using the professor DNS portal; no domain purchase is required.

## Resource configuration

`infra/foundation.yaml` defines a new VPC `10.20.0.0/16`, two public subnets in different AZs, two private database subnets, restricted security groups, a private encrypted 20-GB PostgreSQL `db.t4g.micro`, daily automated backups with one-day retention, deletion protection, private versioned S3 and four generated runtime/database secrets. A fifth secret stores the initial staff login for its owner. It creates no NAT gateway. This account's free plan rejected seven-day backup retention; the deployed database uses one day without upgrading the account. The selected regional default was PostgreSQL 18.3; local tests use 18 and CI uses 17.

The independent Elastic Beanstalk application/environment (`srca-intex` / `srca-intex-web`) uses **Node 24, AL2023 platform 6.12.4**. It has an application load balancer in both public subnets, minimum 1 / maximum 1 `t3.micro` app instance, an 8-GB gp3 root volume, no SSH/key pair, required IMDSv2, enhanced health, `/readyz` health check and seven-day logs. The instance uses standard CPU credits to avoid surplus CPU-credit charges; check that setting after any replacement instance is created. App instances use public IPv4 for outbound package/Secrets/S3 access, with inbound HTTP allowed only from the project ALB. RDS remains private. ALB-to-instance HTTP remains inside this VPC; public traffic must use HTTPS.

The existing VPCs reviewed were `10.0.0.0/16` and `172.31.0.0/16`; the course additionally prohibits `10.10.0.0/16`. AWS validated the template, and the corrected `srca-intex-core` stack completed creation. Keep future networks nonoverlapping and validate quotas/account restrictions before making changes.

## Low-traffic estimate

> **Updated estimate:** see [COSTS.md](COSTS.md) for the per-service monthly costs checked on December 1, 2026 (about $62–68 a month before credits), account ownership after handoff, and build-vs-buy decisions. The table below is the original planning envelope.

Budget estimate before credits, based on a small us-east-2 deployment, roughly 168 hours for a week / 730 for a month:

| Component | Weekly | Monthly |
|---|---:|---:|
| 1 t3.micro app + small EBS | $2–3 | $8–11 |
| ALB hourly charge and light LCU traffic | $4–6 | $17–25 |
| About 3 public IPv4 addresses (2 ALB, 1 app) | $2.52 | $10.95 |
| Small PostgreSQL instance + 20 GB storage | $3–6 | $13–26 |
| Four secrets, S3, backups, logs and light transfer | $1–4 | $3–12 |
| **Planning envelope with headroom** | **$20–35** | **$60–100** |

These are estimates, not a billing cap. Traffic, scale-out, CPU credits, retained backups/object versions and existing lab resources can add charges. Credit eligibility/remaining balance must be checked privately in Billing; do not publish account billing details in this repository. No paid-plan upgrade or new paid AI/email subscription is included. Use cost allocation tags `Project=srca-intex`, configure budget alerts, and inspect daily usage. Alerts do not stop charges.

Sources checked 2026-11-30: [EC2](https://aws.amazon.com/ec2/pricing/on-demand/), [ALB](https://aws.amazon.com/elasticloadbalancing/pricing/), [VPC IPv4](https://aws.amazon.com/vpc/pricing/), [RDS](https://aws.amazon.com/rds/postgresql/pricing/), [Secrets Manager](https://aws.amazon.com/secrets-manager/pricing/). Refresh prices before committing to hosting.

## Deployment sequence

1. Confirm resource/spend approval, account free-plan limitations, region, quotas and currently unused hostname. Validate the template with CloudFormation, review a change set, then create only this new stack. Review deletion/snapshot/retention behavior before accepting it.
2. Request an **ACM public certificate in us-east-2** for `srca.3-06.is404.net`. Add only its supplied validation CNAME in the professor portal. Wait for `Issued`. Do not alter the existing lab certificate's validation record.
3. Create an EB service role using AWS's recommended enhanced-health/service policies. Create a separate EC2 instance profile with the recommended EB web-tier role policy, `AmazonSSMManagedInstanceCore` for controlled administration, and a project-specific inline policy granting `secretsmanager:GetSecretValue` **only** on RuntimePassword, SessionSecret, MfaKey; `s3:GetObject/PutObject/DeleteObject` only on `PhotoBucket/*`; and `s3:ListBucket` only on PhotoBucket. AWS-managed encryption avoids a custom KMS grant. Never grant the runtime profile access to OwnerPassword or unrelated resources. An administrator, not the app, runs migrations.
4. Package with `npm run package:aws`. Create the new EB environment using its source ZIP, project VPC/subnets/groups, ALB certificate/listeners, instance profile and settings above. Initial health may be red until DB bootstrap; do not weaken `/readyz` to hide it. Verify selected Node platform supports Secrets Manager environment injection.
5. Set nonsecret environment values below. Under EB **environment secrets**, map the three secret variables to their individual secret ARNs using `aws:elasticbeanstalk:application:environmentsecrets`. Do not paste secret values into ordinary environment fields, logs, repo files or screenshots. Secrets are fetched at environment boot; rotate via controlled restart/redeploy.
6. Bootstrap privately: use an authorized Session Manager port-forwarding session through the app instance to the RDS endpoint (no inbound SSH), or an approved temporary VPC administration environment. Run migration/seed scripts as `srca_owner` using the owner secret retrieved privately. For a loopback tunnel, set `DB_TLS_SERVER_NAME` to the actual RDS endpoint and retain CA validation. Run `infra/runtime-grants.sql` through psql and privately set `srca_app`'s password to RuntimePassword. Create the first staff admin through `npm run staff:create` as an operator, then discard owner credentials from the shell. The normal web process uses only `srca_app`.
7. In the DNS portal add **only** `srca` CNAME → the new EB environment's hostname. ACM's separate CNAME remains. Configure listener 443 with ACM and listener 80 redirect to 443; application HTTPS redirect is a second guard. Verify `/healthz` and `/readyz`, then external HTTPS pages, MFA, inquiry → CRM, field → review → public metric and S3 media/withdrawal. Do not report deployment complete until these pass.
8. Save resource IDs, deployed commit, selected platform/engine, certificate expiry/renewal status, cost observations and verification evidence in team handoff documentation. Do not record secrets. Exercise backup restore into a separate temporary database before marking backup recovery complete.

| Environment variable | Production value |
|---|---|
| NODE_ENV | production |
| PUBLIC_ORIGIN | https://srca.3-06.is404.net |
| DB_HOST / DB_PORT / DB_NAME / DB_USER | DatabaseHost output / 5432 / srca / srca_app |
| DB_PASSWORD | RuntimePassword secret ARN via EB environment secrets |
| DB_SSL | true (bundled AWS RDS CA is used) |
| SESSION_SECRET | SessionSecret ARN via EB environment secrets |
| MFA_ENCRYPTION_KEY | MfaKey ARN via EB environment secrets |
| STORAGE_DRIVER / S3_BUCKET / AWS_REGION | s3 / PhotoBucket output / us-east-2 |
| TRUST_PROXY_HOPS | 2 (ALB + nginx; recheck if topology changes) |

Do not set `DATABASE_URL` alongside separate production DB variables. Do not run schema migrations from every app startup. The original foundation uses manual operator releases. The approved site-change extension now uses a GitHub App and a separate main-only AWS OIDC deployment role, with explicit human approval; there are no long-lived AWS keys in GitHub. See [SITE-CHANGES.md](SITE-CHANGES.md) and infra/site-deploy.yaml for the applied setup.

The professor DNS portal currently offers A/CNAME only. SPF/DMARC TXT records require instructor help or another controlled sending domain. Do not claim email authentication completed because the website's CNAME works.

References: [EB Node platform](https://docs.aws.amazon.com/elasticbeanstalk/latest/platforms/platforms-supported.html#platforms-supported.nodejs), [EB environment secrets](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html), [RDS TLS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html), [SSM port forwarding](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html).


## Optional integration secret grants — December 2, 2026

The existing srca-eb-app instance role also has exact-secret inline grants for optional integrations: SrcaGitHubAppSigningKey reads the site GitHub App signing-key secret described in SITE-CHANGES.md; SrcaStripeSecrets reads only the two Stripe secrets below. Nick explicitly approved the Stripe grant, AWS validation passed, and applied-policy readback plus individual access simulations matched. Existing runtime policies were preserved.

- arn:aws:secretsmanager:us-east-2:024505387065:secret:srca-intex/stripe-secret-key-jWxfHX
- arn:aws:secretsmanager:us-east-2:024505387065:secret:srca-intex/stripe-webhook-secret-sZaMKq

The Stripe grant allows only secretsmanager:GetSecretValue. These are applied additions outside the original foundation template; preserve/reapply the exact-secret grants after role or secret replacement. Jackson reported sandbox credentials and owns STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET environment-secret setup and checkout/webhook acceptance. Granting access alone does not configure Stripe or establish successful payment handling. Never place secret values in ordinary Beanstalk environment settings, Git or handoff documents.
