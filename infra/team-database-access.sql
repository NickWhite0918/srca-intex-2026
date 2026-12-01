-- Applied on 2026-11-30 after explicit owner approval and available snapshot srca-pre-team-access-20261130.
-- Operational access bootstrap, not an application migration. Do not rerun on the shared database.
-- Individual passwords are generated privately and stored in each user's scoped Secrets Manager secret.
BEGIN;
CREATE ROLE srca_migrators NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT srca_migrators TO srca_owner WITH SET TRUE;
GRANT CONNECT ON DATABASE srca TO srca_migrators;
GRANT USAGE, CREATE ON SCHEMA public TO srca_migrators;
CREATE ROLE srca_jackson LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE srca_tye LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE srca_tanner LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT CONNECT ON DATABASE srca TO srca_jackson, srca_tye, srca_tanner;
GRANT srca_migrators TO srca_jackson, srca_tye, srca_tanner WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
DO $$
DECLARE obj record;
BEGIN
  IF current_database() <> 'srca' THEN RAISE EXCEPTION 'Wrong database'; END IF;
  FOR obj IN SELECT schemaname,tablename FROM pg_tables WHERE schemaname='public' AND tableowner='srca_owner'
  LOOP EXECUTE format('ALTER TABLE %I.%I OWNER TO srca_migrators',obj.schemaname,obj.tablename); END LOOP;
END $$;
-- ALTER TABLE OWNER also changes its owned sequences. No row content or table definition changes here.
ALTER DEFAULT PRIVILEGES FOR ROLE srca_migrators IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO srca_app;
ALTER DEFAULT PRIVILEGES FOR ROLE srca_migrators IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO srca_app;
REVOKE ALL ON knex_migrations, knex_migrations_lock FROM srca_app;
-- Passwords must be set privately before enabling use; no credentials belong in this file.
COMMIT;
-- For each migration connection: SET ROLE srca_migrators before creating/changing objects.
-- Use PGOPTIONS='-c role=srca_migrators' with npm run db:migrate after validating that path.
-- Do not grant membership in srca_owner: it is an RDS administrator.
