-- Public username (phase 4.3D-B1: schema and rules only). A username is a human-friendly handle, NEVER an identity:
-- authentication and authorization keep using users.id (the identity provider's user id). No endpoint writes
-- these columns yet (claim/change logic is B2), so this migration only prepares storage and its invariants.
--
-- Columns. Both are nullable and there is NO backfill: existing users simply have no username until they claim
-- one, and inventing handles for them would be a product decision, not a schema one. username_changed_at is NULL
-- until the first change is recorded (the rename cooldown that will read it is B2, not here).
--
-- Canonical form. The database stores the CANONICAL form only: lowercase ASCII letters, digits, '.' and '_',
-- 3..30 characters, no leading/trailing separator, no two adjacent separators, at least one letter. Together
-- the column type and the CHECK constraints below reject anything else (including uppercase), so a plain unique
-- index is enough to make uniqueness case-insensitive: there is no second spelling of a name that could be
-- stored. The UPPER length bound (31+ characters) is enforced by the VARCHAR(30) column type itself (SQLSTATE
-- 22001, applied at assignment BEFORE any CHECK is evaluated); users_username_length_check therefore effectively
-- enforces the LOWER bound, and also states the upper bound for documentation and defense in depth (for example
-- if the column type were ever widened). The format CHECK covers everything else. No citext and no
-- expression index. The application applies the same rules (com.tripsync.user.Usernames) before writing, and a
-- shared test corpus keeps the Java rules and these CHECKs in agreement. The regular expressions only accept the
-- ASCII range a-z0-9, so accented letters, the Kelvin sign, fullwidth letters, zero-width characters and
-- whitespace (a trailing newline included: '$' only matches at the very end of the string) are all rejected.
--
-- Uniqueness authority. The database is the final authority. Two concurrent claims of the same name: the second
-- INSERT/UPDATE waits on the first one's uncommitted index entry; if the first commits, the second fails with
-- SQLSTATE 23505 on users_username_key (if the first rolls back, the second proceeds). NULLs are never equal in
-- a unique index, so any number of users may have no username.
--
-- Not in the database. Reserved names (admin, support, ...) are an application-level list
-- (reserved-usernames.txt), not a table: changing it must not need a migration. Lookalike/confusable detection is
-- out of scope. The cooldown/rename rules are B2.
--
-- Rolling-deploy safety. Older code never mentions these columns: its INSERT INTO users (id, email, display_name)
-- leaves username NULL, which every constraint accepts, and Hibernate ignores unmapped columns when validating
-- an older entity. Old and new instances can therefore run side by side.
--
-- Operations. Nothing here is PostgreSQL-version specific (works on 17 and 18). ADD COLUMN of a nullable column
-- without a default is a metadata-only change; the CHECK constraints are validated against the existing rows
-- (all NULL, so they pass) under the same brief ACCESS EXCLUSIVE lock. CREATE UNIQUE INDEX takes a SHARE lock
-- (blocks writes to users, not reads) while it builds; users is small, so the plain, non-CONCURRENT form is fine
-- and keeps the migration in one transaction.
ALTER TABLE users
    ADD COLUMN username VARCHAR(30),
    ADD COLUMN username_changed_at TIMESTAMPTZ,
    ADD CONSTRAINT users_username_length_check CHECK (char_length(username) BETWEEN 3 AND 30),
    ADD CONSTRAINT users_username_format_check CHECK (username ~ '^[a-z0-9]+([._][a-z0-9]+)*$' AND username ~ '[a-z]'),
    ADD CONSTRAINT users_username_changed_check CHECK (username_changed_at IS NULL OR username IS NOT NULL);

CREATE UNIQUE INDEX users_username_key ON users (username);
