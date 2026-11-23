-- Trip membership. trip_members is the authoritative source for "who may see this trip": the owner is
-- also a member (role OWNER), so every read is one membership join. trips.owner_id is kept (it is the
-- trip's creator/owner as before and what the API reports as ownerId).
--
-- Integrity (the database, not only the application, keeps these true):
--   * exactly one OWNER row per trip  -> partial unique index trip_members_one_owner_idx
--   * trips.owner_id always has its OWNER row -> deferred composite foreign key trips_owner_member_fk
--     (id, owner_id, owner_role) -> trip_members (trip_id, user_id, role), where owner_role is a constant
--     generated column 'OWNER'. DEFERRABLE INITIALLY DEFERRED lets one transaction insert the trip and its
--     owner row in either order and lets a trip be deleted together with its members (ON DELETE CASCADE
--     below); a trip without its OWNER row, or an OWNER row that is deleted/demoted/re-assigned while the
--     trip exists, is rejected at the latest at COMMIT. (A deferrable FK, not a trigger, because it is
--     declarative and verified by PostgreSQL's own RI machinery; verified empirically against PostgreSQL
--     18 for: backfill, create in both orders, delete + cascade, owner delete/demote/re-assign, concurrent
--     create/delete.) Known operational notes: ADD COLUMN ... STORED rewrites trips once under an
--     exclusive lock (tiny table today); STORED is explicit because PostgreSQL 18 would otherwise make the
--     column VIRTUAL, which cannot be part of a foreign key; two sessions that delete the OWNER row and
--     the trip at the same time can deadlock (PostgreSQL aborts one, integrity is kept) - the
--     application never deletes an OWNER row on its own, only through the trip.
--
-- The backfill runs BEFORE the consistency constraint is added, so existing trips pass validation.
--
-- Concurrency: Flyway runs this whole file in ONE transaction (PostgreSQL has transactional DDL; the file
-- has no statement that must run outside a transaction). LOCK TABLE trips IN SHARE ROW EXCLUSIVE MODE,
-- taken first thing, before the backfill snapshot, blocks every concurrent INSERT/UPDATE/DELETE on trips (reads
-- stay possible) and is held until the migration commits, i.e. through the backfill, ADD COLUMN and ADD
-- CONSTRAINT. So no trip can appear between the backfill and the constraint validation (it would be a trip
-- without OWNER row and would make ADD CONSTRAINT fail). A trip insert that was waiting proceeds after the
-- commit and is then subject to the deferred FK like any other: it commits only together with its OWNER row.
--
-- Deployment: the previous backend build must not serve trip creation once V3 is applied (it inserts the
-- trip without the OWNER row and its transaction fails at COMMIT on the deferred FK), and old and new
-- builds must not overlap during the V3 deployment: stop the old build, migrate, start the new build.
--
-- PostgreSQL 17 (docker-compose.yml and the Testcontainers fallback pin postgres:17-alpine): reviewed.
-- Everything used here exists since PostgreSQL 12-13 and behaves the same on 17 and 18: STORED generated
-- columns (12; allowed in a foreign key when the FK action is the default NO ACTION, as here), deferrable
-- composite FKs, partial unique indexes, ON DELETE CASCADE, LOCK TABLE, transactional DDL. Only the
-- explicit STORED keyword is version-sensitive (18 defaults to VIRTUAL, which cannot be in an FK); on 17
-- it is simply the only kind, so the explicit keyword is correct on both.

LOCK TABLE trips IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE trip_members (
    trip_id   UUID         NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
    user_id   UUID         NOT NULL REFERENCES users (id),
    role      VARCHAR(10)  NOT NULL,
    joined_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT trip_members_pkey PRIMARY KEY (trip_id, user_id),
    CONSTRAINT trip_members_role_check CHECK (role IN ('OWNER', 'MEMBER')),
    -- target of the composite foreign key from trips
    CONSTRAINT trip_members_trip_user_role_key UNIQUE (trip_id, user_id, role)
);

CREATE UNIQUE INDEX trip_members_one_owner_idx ON trip_members (trip_id) WHERE role = 'OWNER';

-- "Trips accessible to a user", ordered/joined by trip id.
CREATE INDEX trip_members_user_trip_idx ON trip_members (user_id, trip_id);

INSERT INTO trip_members (trip_id, user_id, role, joined_at)
SELECT id, owner_id, 'OWNER', created_at FROM trips;

ALTER TABLE trips ADD COLUMN owner_role VARCHAR(10) GENERATED ALWAYS AS ('OWNER') STORED;

ALTER TABLE trips ADD CONSTRAINT trips_owner_member_fk
    FOREIGN KEY (id, owner_id, owner_role) REFERENCES trip_members (trip_id, user_id, role)
    DEFERRABLE INITIALLY DEFERRED;
