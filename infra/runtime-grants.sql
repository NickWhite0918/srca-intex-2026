-- Run as database owner using psql over a private connection/SSM tunnel.
-- psql prompts for the role password. Never put it in this file or shell history.
-- Migrate as owner first. Use a dedicated app role at runtime.
CREATE ROLE srca_app LOGIN;
\password srca_app
GRANT CONNECT ON DATABASE srca TO srca_app;
GRANT USAGE ON SCHEMA public TO srca_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO srca_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO srca_app;
ALTER DEFAULT PRIVILEGES FOR ROLE srca_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO srca_app;
ALTER DEFAULT PRIVILEGES FOR ROLE srca_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO srca_app;
REVOKE ALL ON knex_migrations, knex_migrations_lock FROM srca_app;
-- Set the role password to the RuntimePassword secret, then discard clipboard/history.
-- The app does not run migrations automatically on startup.
