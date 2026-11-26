-- Phase 5.2A: itinerary activities, database foundations only (no application code reads or writes this table yet).
--
-- Date and time are the LOCAL wall clock of the destination: a calendar date and optional times, never instants,
-- never converted. activity_date NULL is the unscheduled backlog. Times need a date; an end needs a start and
-- differs from it; an end EARLIER than the start is valid and means the following day (overnight).
--
-- Minute precision: TIME(0) only drops fractions of a second (it rounds them), it keeps seconds, so the
-- *_time_check constraints require a whole minute. They also refuse 24:00, which TIME accepts and which is not a
-- time of day (00:00 .. 23:59).
--
-- The title CHECK refuses a title of ASCII whitespace only (btrim with an explicit list, independent of locale;
-- \x0B is the vertical tab, E'' has no \v). Unicode normalisation and the other text rules are the application's.
--
-- Not enforced here, on purpose: whether the date lies within the trip (it may fall outside after the trip's dates
-- change, and is then kept as it is) and the maximum number of activities per trip. Both belong to the service.
-- position orders activities that have no time; it is not unique, ties are broken by id.
--
-- Integrity: deleting a trip deletes its activities (ON DELETE CASCADE). created_by is the author, for
-- information only: it is NOT tied to trip_members, so an activity stays when its author leaves, is removed or
-- ownership changes hands. Its foreign key has NO cascade (like trip_invitations.invited_by): the future
-- account-deletion policy must handle these rows explicitly.
--
-- Locking and deployment: a new, empty table. Adding its foreign keys briefly blocks writes to trips and users
-- (SHARE ROW EXCLUSIVE) while this transaction runs. Purely additive: older instances ignore the table, and a
-- trip they delete still takes its activities with it. PostgreSQL 17 and 18: only long-standing features.

CREATE TABLE activities (
    id            UUID          NOT NULL DEFAULT gen_random_uuid(),
    trip_id       UUID          NOT NULL,
    title         VARCHAR(100)  NOT NULL,
    description   VARCHAR(2000),
    category      VARCHAR(20)   NOT NULL DEFAULT 'OTHER',
    activity_date DATE,
    start_time    TIME(0),
    end_time      TIME(0),
    location_name VARCHAR(100),
    address       VARCHAR(300),
    status        VARCHAR(10)   NOT NULL DEFAULT 'PLANNED',
    position      INTEGER       NOT NULL,
    version       INTEGER       NOT NULL DEFAULT 0,
    created_by    UUID          NOT NULL,
    created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT activities_pkey PRIMARY KEY (id),
    CONSTRAINT activities_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT activities_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT activities_title_check CHECK (btrim(title, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT activities_category_check CHECK (category IN ('TRANSPORT', 'ACCOMMODATION', 'FOOD_AND_DRINK',
        'SIGHTSEEING', 'LEISURE', 'SHOPPING', 'NATURE', 'NIGHTLIFE', 'OTHER')),
    CONSTRAINT activities_status_check CHECK (status IN ('PLANNED', 'COMPLETED', 'CANCELLED')),
    CONSTRAINT activities_position_check CHECK (position >= 0),
    CONSTRAINT activities_version_check CHECK (version >= 0),
    CONSTRAINT activities_start_needs_date_check CHECK (start_time IS NULL OR activity_date IS NOT NULL),
    CONSTRAINT activities_end_needs_start_check CHECK (end_time IS NULL OR start_time IS NOT NULL),
    CONSTRAINT activities_end_differs_check CHECK (end_time <> start_time),
    CONSTRAINT activities_start_time_check
        CHECK (EXTRACT(SECOND FROM start_time) = 0 AND start_time < TIME '24:00'),
    CONSTRAINT activities_end_time_check
        CHECK (EXTRACT(SECOND FROM end_time) = 0 AND end_time < TIME '24:00')
);

-- A trip's activities in itinerary order, and the lookup of the trip cascade.
CREATE INDEX activities_trip_date_position_idx ON activities (trip_id, activity_date, position, id);
