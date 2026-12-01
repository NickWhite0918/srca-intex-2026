-- Applied on 2026-11-30 after Nick narrowed access to Tanner using his existing AWS account.
-- Operational access correction; not an application migration. Do not blindly rerun.
BEGIN;
ALTER ROLE srca_jackson NOLOGIN;
ALTER ROLE srca_tye NOLOGIN;
REVOKE srca_migrators FROM srca_jackson, srca_tye;
COMMIT;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
WHERE usename IN ('srca_jackson','srca_tye') AND pid <> pg_backend_pid();
-- Tanner's personal database role and shared migration ownership remain intact.
-- The three direct IAM identities were separately blocked and removed from the project IAM group.
