# Initial threat model and reporting

Keep vulnerabilities and real personal data out of public issues. Tell the repository owner privately. This private course foundation has not received a production security assessment.

| Boundary / threat | Current control | Remaining work |
|---|---|---|
| Public form: spam, forged requests, injected content | CSRF, bounded inputs, honeypot, shared rate limits, EJS escaping, parameterized queries | Tune abuse rules and operational alerts |
| Staff account theft | Scrypt, generic login errors, session regeneration, mandatory TOTP, encrypted secrets, token replay counter, secure production cookies | MFA recovery/rotation runbook exercise, identity review and session revocation UI |
| Viewer or field user escalating permissions | Every staff/API route enforces roles; user status loaded each request | Review roles with client; separate reviewer from field editor if needed |
| Duplicate or conflicting offline sync | Stable UUID, transaction/advisory lock, payload hash, retained conflict, account-bound queue | Explicit resolution UI; multi-device and physical phone checks |
| Stolen shared device / browser storage loss | Private queue scoped to account; no staff/API responses cached; logout clears session | Queue is not encrypted at rest; browser can evict storage. Use dedicated locked devices, sync promptly, and agree an explicit queue erase/export policy |
| Private or unconsented publication | Approved-only queries, upload gate, consent linkage, withdrawal checked on every media request, no-store media | Client retention/purge policy, recovery from backup, avoid real minors' data until reviewed |
| Malicious photo / storage exhaustion | File count/size bounds, Sharp decode/resize, WebP only, private storage, authenticated owner upload | Aggregate quotas, lifecycle and alerting; monitor decompression/memory limits |
| AWS or DB compromise | Proposed private encrypted RDS, TLS CA validation, restricted security groups, runtime IAM role, secret injection, private S3 | Deploy/review policies, DB least-privilege role, backup restore, secret rotation |
| Secrets/PII in logs or AI | No production credentials in repo; audit metadata avoids notes/photos/passwords | Review provider data handling before AI; approve retention and disclosure |
| Dependency / supply chain | Lockfile, npm ci, audit in CI, scoped deployment bundle | Keep updates reviewed; continuously monitor advisories |

Audit records are append-only through the application, not tamper-proof against the database owner. Do not log request bodies or secrets when adding diagnostics. Production deployment is blocked until the actual HTTPS, IAM, private DB, consent policy and recovery checks in the runbook are reviewed.
