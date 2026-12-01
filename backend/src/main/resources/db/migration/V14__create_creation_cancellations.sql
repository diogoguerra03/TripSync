-- Phase 7.7B: cancellation tombstones. A row says that the creation with this client key, by this account, in this
-- trip, of this kind, will never happen. It is how an app that got no answer learns the outcome for certain: a
-- missing record only means "not yet", a tombstone means "never".
--
-- Identifiers and a time only: no amount, name or text of the request that was cancelled is known here.
--
-- Written under the trip row lock, which every creation takes too, and only while no record has the key. Kept until
-- the trip is deleted (cascade). created_by is an account, without cascade: a future account deletion has to cover
-- these rows, like every other created_by.
--
-- THE TRIGGERS keep the promise even against an application instance that does not know this table (one from before
-- V14 still running during a deployment): the insert of a record whose key is cancelled fails. The application
-- looks first, under the trip lock, and never reaches them.
--
-- Deployment: additive. PostgreSQL 17 and 18: only long-standing features.

CREATE TABLE creation_cancellations (
    trip_id    UUID        NOT NULL,
    created_by UUID        NOT NULL,
    kind       VARCHAR(10) NOT NULL,
    client_key UUID        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT creation_cancellations_pkey PRIMARY KEY (trip_id, created_by, kind, client_key),
    CONSTRAINT creation_cancellations_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT creation_cancellations_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT creation_cancellations_kind_check CHECK (kind IN ('EXPENSE', 'SETTLEMENT'))
);

CREATE FUNCTION refuse_cancelled_creation() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM creation_cancellations c
               WHERE c.trip_id = NEW.trip_id AND c.created_by = NEW.created_by AND c.kind = TG_ARGV[0]
                 AND c.client_key = NEW.client_key) THEN
        -- No ids in the message: it may reach a log.
        RAISE EXCEPTION 'this creation was cancelled (creation_cancelled)'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'creation_cancelled';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER expenses_cancelled_creation_trigger
    BEFORE INSERT ON expenses
    FOR EACH ROW EXECUTE FUNCTION refuse_cancelled_creation('EXPENSE');

CREATE TRIGGER settlements_cancelled_creation_trigger
    BEFORE INSERT ON settlements
    FOR EACH ROW EXECUTE FUNCTION refuse_cancelled_creation('SETTLEMENT');
