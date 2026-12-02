-- Phase 9.2: shared bookings of a trip (flights, stays, trains, rentals, reservations...).
--
-- A booking holds NO money: no amount, no currency, nothing a financial total could read. It may point to ONE expense
-- for the figures, and to ONE activity of the itinerary.
--
-- TIME. Each endpoint (start, end) is a LOCAL date, a local time of whole minutes and an IANA zone NAME, all optional but
-- tied: a time needs a date, a zone needs a time, an end needs a start date. No offset and no instant is stored, so
-- the zone is what makes a local time exact (which instant it is, in the application). Whether the zone is a real IANA
-- region, whether the local time exists or is ambiguous around a daylight-saving change, and the order of start and end
-- across zones are the application's rules (the database cannot know the zone database of the application's JDK).
-- Dates are limited to 1900-01-01 .. 2200-12-31, which also refuses 'infinity'.
--
-- CATEGORY. origin and destination (a pickup and a return for a car) only exist for FLIGHT, TRAIN, BUS and CAR_RENTAL.
-- url is https only; the application normalises it, the check is a backstop.
--
-- ACTIVITY LINK: (trip_id, activity_id) references the activity itself with ON DELETE SET NULL (activity_id), so the
-- link ends in the same statement as the deletion, also from an instance that knows nothing of bookings, and it can
-- never name another trip's activity. Only activity_id is cleared (PostgreSQL 15 or later, as V15). The trigger below
-- then moves the booking's version, so an edit based on the booking as it was linked is refused instead of linking an
-- activity that is gone.
--
-- EXPENSE LINK: (trip_id, expense_id) references the expense, no cascade. Expenses are only ever soft-deleted
-- (deleted_at), so the row and the link stay; reading treats a soft-deleted expense as "no live link" and the client
-- unlinks explicitly. The only hard delete of an expense is the trip's cascade, which removes the bookings in the
-- same statement (the check is NO ACTION, evaluated at the end of the statement). Several bookings may reference the
-- same expense, each at most one: there is deliberately no unique constraint on expense_id.
--
-- created_by is an account without cascade, not tied to memberships (like checklists.created_by): a booking stays when
-- its creator leaves. A future account deletion has to cover it. Deleting a trip takes its bookings.
-- The limit per trip is the application's, exact under the trip lock.
--
-- Deployment: one new, empty table, plus UNIQUE (trip_id, id) on activities as the target of the composite key
-- (expenses already has it). ALTER TABLE ... ADD CONSTRAINT ... UNIQUE takes an ACCESS EXCLUSIVE lock on activities
-- while the index is built, which briefly blocks reads as well as writes of that table. Adding the table's foreign
-- keys briefly blocks writes to trips, users, activities and expenses. Additive: older instances ignore the table;
-- their activity and trip deletions are handled here.

ALTER TABLE activities ADD CONSTRAINT activities_trip_id_key UNIQUE (trip_id, id);

CREATE TABLE bookings (
    id              UUID         NOT NULL DEFAULT gen_random_uuid(),
    trip_id         UUID         NOT NULL,
    category        VARCHAR(20)  NOT NULL,
    status          VARCHAR(10)  NOT NULL DEFAULT 'PLANNED',
    title           VARCHAR(100) NOT NULL,
    provider        VARCHAR(100),
    confirmation_ref VARCHAR(64),
    start_date      DATE,
    start_time      TIME(0),
    start_tz        VARCHAR(64),
    end_date        DATE,
    end_time        TIME(0),
    end_tz          VARCHAR(64),
    origin          VARCHAR(100),
    destination     VARCHAR(100),
    location_name   VARCHAR(100),
    address         VARCHAR(300),
    url             VARCHAR(500),
    notes           VARCHAR(2000),
    activity_id     UUID,
    expense_id      UUID,
    version         INTEGER      NOT NULL DEFAULT 0,
    created_by      UUID         NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT bookings_pkey PRIMARY KEY (id),
    CONSTRAINT bookings_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT bookings_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT bookings_activity_fk FOREIGN KEY (trip_id, activity_id)
        REFERENCES activities (trip_id, id) ON DELETE SET NULL (activity_id),
    CONSTRAINT bookings_expense_fk FOREIGN KEY (trip_id, expense_id) REFERENCES expenses (trip_id, id),
    CONSTRAINT bookings_category_check CHECK (category IN ('FLIGHT', 'ACCOMMODATION', 'TRAIN', 'BUS', 'CAR_RENTAL',
        'RESTAURANT', 'ACTIVITY', 'OTHER')),
    CONSTRAINT bookings_status_check CHECK (status IN ('PLANNED', 'BOOKED', 'CANCELLED')),
    CONSTRAINT bookings_version_check CHECK (version >= 0),
    CONSTRAINT bookings_title_check CHECK (btrim(title, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_provider_check CHECK (btrim(provider, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_confirmation_ref_check CHECK (btrim(confirmation_ref, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_notes_check CHECK (btrim(notes, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_origin_check CHECK (btrim(origin, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_destination_check CHECK (btrim(destination, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_location_name_check CHECK (btrim(location_name, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_address_check CHECK (btrim(address, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT bookings_start_time_needs_date_check CHECK (start_time IS NULL OR start_date IS NOT NULL),
    CONSTRAINT bookings_start_tz_needs_time_check CHECK (start_tz IS NULL OR start_time IS NOT NULL),
    CONSTRAINT bookings_end_time_needs_date_check CHECK (end_time IS NULL OR end_date IS NOT NULL),
    CONSTRAINT bookings_end_tz_needs_time_check CHECK (end_tz IS NULL OR end_time IS NOT NULL),
    CONSTRAINT bookings_end_needs_start_check CHECK (num_nonnulls(end_date, end_time, end_tz) = 0 OR start_date IS NOT NULL),
    CONSTRAINT bookings_tz_check CHECK (btrim(start_tz) <> '' AND btrim(end_tz) <> ''),
    CONSTRAINT bookings_time_check CHECK (
        (start_time IS NULL OR (EXTRACT(SECOND FROM start_time) = 0 AND start_time < TIME '24:00'))
        AND (end_time IS NULL OR (EXTRACT(SECOND FROM end_time) = 0 AND end_time < TIME '24:00'))),
    CONSTRAINT bookings_date_check CHECK (
        (start_date IS NULL OR start_date BETWEEN DATE '1900-01-01' AND DATE '2200-12-31')
        AND (end_date IS NULL OR end_date BETWEEN DATE '1900-01-01' AND DATE '2200-12-31')),
    CONSTRAINT bookings_route_category_check CHECK (
        (origin IS NULL AND destination IS NULL) OR category IN ('FLIGHT', 'TRAIN', 'BUS', 'CAR_RENTAL')),
    CONSTRAINT bookings_url_check CHECK (url ~ '^https://[^[:space:][:cntrl:]]+$')
);

-- A trip's bookings in display order, and the lookup of the trip cascade.
CREATE INDEX bookings_trip_start_idx ON bookings (trip_id, start_date, start_time, id);

-- For the unlinking that an activity's deletion causes, and for finding what links to an expense.
CREATE INDEX bookings_activity_idx ON bookings (trip_id, activity_id) WHERE activity_id IS NOT NULL;
CREATE INDEX bookings_expense_idx ON bookings (trip_id, expense_id) WHERE expense_id IS NOT NULL;

-- Fires for the referential action too. A write that already moved the version (the application's own unlinking) is
-- left alone.
CREATE FUNCTION booking_activity_unlinked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.version = OLD.version THEN
        NEW.version := OLD.version + 1;
        NEW.updated_at := clock_timestamp();
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER bookings_activity_unlinked_trigger
    BEFORE UPDATE OF activity_id ON bookings
    FOR EACH ROW
    WHEN (OLD.activity_id IS NOT NULL AND NEW.activity_id IS NULL)
    EXECUTE FUNCTION booking_activity_unlinked();
