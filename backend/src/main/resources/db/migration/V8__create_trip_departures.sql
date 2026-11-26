-- Phase 4.3E: membership lifecycle. One row per (trip, user) that left or was removed, with the latest time.
--
-- Why: when a member is removed, the application has no trustworthy email for that account (users.email may be
-- stale and is not verified), so it cannot find every invitation that is theirs. Instead it remembers the
-- departure: when that account later tries an invitation (and has thereby proven which account it is), one
-- created at or before departed_at counts as revoked. A newer invitation works. This is not a ban.
--
-- departed_at and trip_invitations.created_at are both clock_timestamp() values taken under the trip row lock, so
-- "created before the departure" is their order as long as the database clock does not step backwards.
-- departed_at itself only ever moves forward. Departures from before this migration are not known and
-- are not backfilled.
--
-- Rows are only meaningful while the trip and the account exist, so both foreign keys cascade.
-- Purely additive (a new table); old instances ignore it, but they neither record nor enforce departures.

CREATE TABLE trip_departures (
    trip_id     UUID        NOT NULL,
    user_id     UUID        NOT NULL,
    departed_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT trip_departures_pkey PRIMARY KEY (trip_id, user_id),
    CONSTRAINT trip_departures_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT trip_departures_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
