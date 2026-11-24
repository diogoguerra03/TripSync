-- Invitation send events (phase 4.3B-3: resend). One row per LOGICAL send of an invitation: its creation
-- ('CREATE') and every accepted resend ('RESEND'). No email is delivered in this phase (no provider); the row
-- records the send attempt that the owner was allowed to make.
--
-- DEPLOYMENT REQUIREMENT. Stop every older (pre-V5) backend instance BEFORE applying this migration: pre-V5 code
-- does not record invitation send events (trip_invitation_sends). An old instance that keeps creating invitations
-- after V5 would write invitation rows without a CREATE send event and silently loosen the rolling-hour limit.
-- All backend instances must run V5-compatible code before invitation writes (create/resend) resume. No rolling
-- or overlapping deploy for V5.
--
-- Why this table exists. Until V4 the hourly send limit counted invitation ROWS by last_sent_at. A resend moves
-- last_sent_at, so a row created at t0 and resent at t0+30min counts ONCE (at t0+30min) and the first send
-- silently leaves the window: 20 invitations created and each resent within the hour would count 20, not 40, and
-- the 30-per-hour cap would be undercounted. A true rolling-hour count needs one row per send event, which is
-- what this table is. invitations.last_sent_at stays as the "last send" denormalisation (the 60 s resend
-- cooldown reads it); trip_invitation_sends is the authority for the hourly count.
--
-- Resend does NOT extend expires_at (the V4 comments say a resend "must also extend expires_at"; 4.3B-3 decided
-- otherwise: an invitation keeps its original lifetime). The V4 CHECKs still hold: a resend only moves last_sent_at
-- forward, and the application re-checks expires_at > the new last_sent_at in the same UPDATE.
--
-- Backfill. Every existing invitation gets ONE 'CREATE' event with sent_at = created_at. In every V4 row
-- last_sent_at = created_at (the only writer set both from one clock reading and no resend existed), so the
-- hourly window is equivalent immediately after the migration: the limit is neither reset nor loosened. Defensively,
-- should a row ever have last_sent_at > created_at (the V4 CHECK would allow it), one extra 'RESEND' event at
-- last_sent_at is backfilled; that can only make the count stricter than before, never looser.
--
-- Integrity: ON DELETE CASCADE on both foreign keys. Invitation rows are never deleted by the application
-- (terminal rows are history), so send rows go away only with their trip (trip -> invitations -> sends).
-- Terminal invitations keep their send rows, so they keep counting while inside the window.
--
-- Locking: every writer of this table first holds the TRIP ROW lock (SELECT ... FOR UPDATE on trips), taken by
-- create and resend before they count and insert. Order everywhere: trip row, invitation row, send rows (send
-- rows are only INSERTed, never updated or locked by anything else), so there are no new lock cycles. The trip
-- lock serialises counting and inserting, so concurrent creates and resends can never exceed the cap.
--
-- Indexes: (trip_id, sent_at DESC) serves the hourly count and the "Nth most recent send" lookup of Retry-After;
-- (invitation_id) serves the cascade from invitations (and per-invitation history).
--
-- New table: no LOCK TABLE needed; one Flyway transaction. PostgreSQL 17 (docker-compose.yml, Testcontainers
-- fallback) and 18: reviewed; only long-standing features (gen_random_uuid() built in since 13, CHECK, FKs,
-- INSERT ... SELECT). Nothing PostgreSQL 18-specific.

CREATE TABLE trip_invitation_sends (
    id            UUID        NOT NULL DEFAULT gen_random_uuid(),
    trip_id       UUID        NOT NULL,
    invitation_id UUID        NOT NULL,
    sent_at       TIMESTAMPTZ NOT NULL,
    kind          VARCHAR(10) NOT NULL,
    CONSTRAINT trip_invitation_sends_pkey PRIMARY KEY (id),
    CONSTRAINT trip_invitation_sends_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT trip_invitation_sends_invitation_fk FOREIGN KEY (invitation_id)
        REFERENCES trip_invitations (id) ON DELETE CASCADE,
    CONSTRAINT trip_invitation_sends_kind_check CHECK (kind IN ('CREATE', 'RESEND'))
);

CREATE INDEX trip_invitation_sends_trip_sent_idx ON trip_invitation_sends (trip_id, sent_at DESC);

CREATE INDEX trip_invitation_sends_invitation_idx ON trip_invitation_sends (invitation_id);

INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind)
SELECT trip_id, id, created_at, 'CREATE' FROM trip_invitations;

INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind)
SELECT trip_id, id, last_sent_at, 'RESEND' FROM trip_invitations WHERE last_sent_at > created_at;
