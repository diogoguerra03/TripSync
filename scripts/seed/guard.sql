-- Server-side safety guard of the local development seed. It runs INSIDE the seed transaction and raises (so
-- nothing is written) unless the target is positively identified as an approved local development database.
-- It is authoritative: seed.mjs checks the host too, but this is what the server itself confirms.
--
-- Inputs (set with set_config(..., true) by seed.mjs before this file):
--   seed.expected_db      the database the user selected; must be the one we are really connected to
--   seed.marker           the approval marker the database must carry (see "make seed-approve")
--   seed.require_marker   'on' (default) or 'off' (only for seed-approve itself, which sets the marker)
--   seed.user_email       the existing local account that will own the demo trips
-- Output: seed.user_id (the id of that account), set for this transaction.
DO $guard$
DECLARE
    addr   inet := inet_server_addr();
    marker text;
    uid    uuid;
    found  integer;
    latest numeric;
BEGIN
    IF current_database() <> current_setting('seed.expected_db') THEN
        RAISE EXCEPTION 'seed refused: connected database is not the selected one';
    END IF;
    -- Loopback only. A NULL address is a Unix-domain socket on this machine.
    IF addr IS NOT NULL AND NOT (addr << '127.0.0.0/8'::inet OR addr = '::1'::inet) THEN
        RAISE EXCEPTION 'seed refused: the server is not on a loopback address';
    END IF;
    IF pg_is_in_recovery() THEN
        RAISE EXCEPTION 'seed refused: the server is a read-only replica';
    END IF;
    -- A hosted Supabase project (or a local Supabase stack) has these schemas; this application's own database does not.
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname IN ('auth', 'supabase_functions', 'supabase_migrations', 'pgsodium', 'vault')) THEN
        RAISE EXCEPTION 'seed refused: the database looks like a Supabase database';
    END IF;
    -- The positive identification: a marker that someone deliberately put on THIS database.
    IF coalesce(current_setting('seed.require_marker', true), 'on') <> 'off' THEN
        SELECT shobj_description(oid, 'pg_database') INTO marker FROM pg_database WHERE datname = current_database();
        IF marker IS DISTINCT FROM current_setting('seed.marker') THEN
            RAISE EXCEPTION 'seed refused: the database has not been approved for seeding (run make seed-approve)';
        END IF;
    END IF;
    -- The schema must be the application's, fully migrated (V16 is the latest at the time of writing).
    IF to_regclass('public.flyway_schema_history') IS NULL THEN
        RAISE EXCEPTION 'seed refused: not a migrated TripSync database';
    END IF;
    SELECT max(version::numeric) INTO latest FROM flyway_schema_history WHERE success AND version ~ '^[0-9]+$';
    IF latest IS NULL OR latest < 16 THEN
        RAISE EXCEPTION 'seed refused: the schema is older than the seed expects (migrate first)';
    END IF;
    -- The owner: one existing account, never created here.
    SELECT count(*), min(id::text)::uuid INTO found, uid
        FROM users WHERE lower(email) = lower(current_setting('seed.user_email'));
    IF found <> 1 THEN
        RAISE EXCEPTION 'seed refused: expected exactly one local account for the selected email, found %', found;
    END IF;
    PERFORM set_config('seed.user_id', uid::text, true);
END
$guard$;
