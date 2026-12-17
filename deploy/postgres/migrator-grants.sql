-- Run as the MIGRATOR role (not the administrator): only an object's owner can grant on it. Idempotent. Run it
--   1. after provision-roles.sql and before the first deployment (sets the defaults for every future table and sequence), and
--   2. again right after the first successful start of the backend (the history table now exists and must be protected).
--   PGPASSWORD=<migrator password> psql "host=... dbname=tripsync_prod user=tripsync_migrator sslmode=verify-full sslrootcert=ca.pem" \
--        -v ON_ERROR_STOP=1 -v app=tripsync_app -f deploy/postgres/migrator-grants.sql
\set ON_ERROR_STOP on
-- Everything this role creates from now on (every future Flyway migration) is usable by the application role with data
-- access only: no TRUNCATE, REFERENCES, TRIGGER or DDL.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO :"app";
-- What already exists (a re-run after deployments).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app";
-- Flyway's history is created by the first deployment, which the default privileges above made readable and writable to the
-- app role. The application never touches it (Flyway uses this role), so take it back; a later migration does not
-- recreate the table, so the revoke persists.
SELECT to_regclass('public.flyway_schema_history') IS NOT NULL AS history_exists \gset
\if :history_exists
  REVOKE ALL ON TABLE public.flyway_schema_history FROM :"app";
  \echo 'flyway_schema_history protected'
\else
  \echo 'flyway_schema_history does not exist yet: run this script again after the first deployment'
\endif
