# Temporary full-Admin test login

Nick requested a simple login on the LIVE website, not a sandbox. One operator-provisioned account uses username **test**, a privately chosen password of 12–200 characters, full website Admin permissions and no MFA during a maximum seven-day window. Existing staff keep their roles and normal MFA. No password is seeded in a migration or committed.

This account can read/export/edit/delete real records, invite users, change roles/settings, publish content and approve available code/deployment actions. Shared changes are attributed to one account. It does not grant an AWS-console identity or ownership of external services.

## Enable and disable

The additive migration only adds nullable metadata; it does not create or enable an account. Activation is a separate approved live-access grant.

A permanent Admin can use **Team → Enable or renew temporary live test login**, enter/confirm the password privately and acknowledge full live access. The shared test account cannot renew itself.

Alternatively, from a private interactive operator terminal using the existing database-owner/migration configuration:

```sh
npm run staff:test-login -- status
npm run staff:test-login -- enable --approve-live-admin
```

Enable prompts privately for the password. Do not pass it as an argument or save it in a script. It requires a permanent Admin, invalidates previous test sessions/devices and prints only username/expiry. Re-enabling is another deliberate grant, not an automated renewal.

At /login, enter **test** in the Email field and the privately shared password. CSRF, password hashing, rate limiting, lockout, server roles and audit remain. Only the designated unexpired Admin bypasses MFA; request parameters cannot select that behavior. Sessions last at most eight hours or the remaining window. No 30-day field device is issued. Expiry/disable invalidates access on the next request.

Any Admin can use **Team → Disable shared test login now**. Operators can run:

```sh
npm run staff:test-login -- disable
```

The temporary account does not satisfy the last-permanent-Admin safeguard. Team and its signed-in pages show its LIVE status and expiry. Disabling it does not undo changes or revoke other users/integrations a tester created. Review its audit history and new access before handoff. Permanent organization owners and emergency operators use individual MFA identities.

## Focused verification

Use only a dedicated _test database. Verify normal users still reach MFA, wrong passwords and missing CSRF fail, the exception expires, disable ends existing sessions, no remembered field device is issued, full Admin routes work, and the temporary account cannot replace the final permanent administrator. Live activation does not authorize deleting real records as a smoke test.
