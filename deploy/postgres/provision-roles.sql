-- Least-privilege roles for TripSync on a managed PostgreSQL (written for Aiven Free, works on any PostgreSQL 15+).
-- Run ONCE per database as the provider's administrator, then again only if roles or the database change. Idempotent.
-- It does not create roles or passwords: create the two LOGIN roles in the provider console first (no CREATEDB/CREATEROLE,
-- no membership in an administrator role):
--   migrator  runs Flyway: owns every table, sequence, function and the flyway_schema_history table. No DML is needed.
--   app       the running backend: SELECT/INSERT/UPDATE/DELETE on tables, USAGE/SELECT on sequences; cannot create, alter,
--             drop or truncate anything and has no access to flyway_schema_history.
--
--   psql "host=... port=... dbname=tripsync_prod user=<admin> sslmode=verify-full sslrootcert=ca.pem" \
--        -v ON_ERROR_STOP=1 -v db=tripsync_prod -v migrator=tripsync_migrator -v app=tripsync_app \
--        -f deploy/postgres/provision-roles.sql
-- then, as the migrator, deploy/postgres/migrator-grants.sql (see its header), once before and once after the first deployment.
-- (the admin password via PGPASSWORD, never on the command line or in a file in the repository)
\set ON_ERROR_STOP on
SELECT current_database() = :'db' AS right_database \gset
\if :right_database
\else
  \echo 'refusing to run: connected to a different database than -v db'
  \quit
\endif

-- Nobody but the two roles (and the admin) may connect; PUBLIC loses its defaults.
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"migrator", :"app";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO :"migrator";
GRANT USAGE ON SCHEMA public TO :"app";

-- Connection budget (Aiven Free: 20 in total, some reserved by the provider): the app role may hold at most two pools of
-- 6 (a deployment can overlap two instances); the migrator needs one connection, once, at start-up.
ALTER ROLE :"app" CONNECTION LIMIT 12;
ALTER ROLE :"migrator" CONNECTION LIMIT 2;

-- Table and sequence grants are NOT made here: only an object's owner (the migrator) can grant on it, so they live in
-- migrator-grants.sql, run as the migrator.
