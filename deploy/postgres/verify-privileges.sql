-- Read-only check, run as the administrator after provisioning and after each deployment with migrations.
-- Every row must say ok = t. Nothing is changed.
--   psql ... -v ON_ERROR_STOP=1 -v migrator=tripsync_migrator -v app=tripsync_app -f deploy/postgres/verify-privileges.sql
SELECT 'app cannot create in public' AS check, NOT has_schema_privilege(:'app', 'public', 'CREATE') AS ok
UNION ALL SELECT 'migrator can create in public', has_schema_privilege(:'migrator', 'public', 'CREATE')
UNION ALL SELECT 'app is not a member of any other role', NOT EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = :'app')
UNION ALL SELECT 'migrator is not a member of any other role', NOT EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = :'migrator')
UNION ALL SELECT 'app is not superuser/createdb/createrole', NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app' AND (rolsuper OR rolcreatedb OR rolcreaterole))
UNION ALL SELECT 'every public table is owned by the migrator', NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner <> :'migrator')
UNION ALL SELECT 'app has DML on every table except the history', NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'flyway_schema_history'
    AND NOT (has_table_privilege(:'app', c.oid, 'SELECT') AND has_table_privilege(:'app', c.oid, 'INSERT')
         AND has_table_privilege(:'app', c.oid, 'UPDATE') AND has_table_privilege(:'app', c.oid, 'DELETE')))
UNION ALL SELECT 'app has no TRUNCATE, REFERENCES or TRIGGER on any table', NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    AND (has_table_privilege(:'app', c.oid, 'TRUNCATE') OR has_table_privilege(:'app', c.oid, 'REFERENCES')
      OR has_table_privilege(:'app', c.oid, 'TRIGGER')))
UNION ALL SELECT 'app has no access to flyway_schema_history', to_regclass('public.flyway_schema_history') IS NULL
    OR NOT has_table_privilege(:'app', 'public.flyway_schema_history', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
UNION ALL SELECT 'app has USAGE on every sequence', NOT EXISTS (
    SELECT 1 FROM (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'public' AND c.relkind = 'S' OFFSET 0) s     -- OFFSET 0: filter before the privilege call
    WHERE NOT has_sequence_privilege(:'app', s.oid, 'USAGE'));
