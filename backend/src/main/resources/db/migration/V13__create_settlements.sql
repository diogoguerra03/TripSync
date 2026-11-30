-- Phase 7.5: settlements, the record of money that changed hands outside TripSync. Nothing here moves money.
--
-- A settlement says that one participant paid another. It changes balances, never spending: it is not an expense and
-- has no shares. Amounts are in the minor unit of the trip's currency, 1 .. 99999999999, like every amount (V12).
-- It is not bound to what anybody owes: a payment above that is a record of what happened all the same.
--
-- CURRENCY is repeated and references (trips.id, trips.currency), as expenses do: the database so refuses to change a
-- trip's currency while ANY settlement exists, soft-deleted ones included.
--
-- PARTICIPANTS are the durable identities of V12, never memberships: leaving or removal deletes the membership and
-- leaves the history. A participant grants no access.
--
-- No edit: a wrong record is soft-deleted (deleted_at with deleted_by) and recorded again; there is no restoring.
-- The row, its client_key and its create_fingerprint stay. client_key (unique per trip and creator) and
-- create_fingerprint (SHA-256 of the creation request) are for idempotent creation; no later write touches them.
-- created_by and deleted_by are authenticated accounts, without cascade.
--
-- Deleting a trip cascades to its settlements through the currency reference. As in V12, the two references to a
-- participant have no cascade and are checked at COMMIT: the trip's cascade may remove the participants before it has
-- reached the settlements. Deleting a participant who is still referenced is refused all the same.
--
-- Deployment: purely additive. Older instances never read or write the table, and a trip they delete still takes its
-- settlements with it. PostgreSQL 17 and 18: only long-standing features.

CREATE TABLE settlements (
    id                  UUID        NOT NULL DEFAULT gen_random_uuid(),
    trip_id             UUID        NOT NULL,
    currency            VARCHAR(3)  NOT NULL,
    from_participant_id UUID        NOT NULL,
    to_participant_id   UUID        NOT NULL,
    amount_minor        BIGINT      NOT NULL,
    paid_on             DATE        NOT NULL,
    note                VARCHAR(200),
    created_by          UUID        NOT NULL,
    client_key          UUID        NOT NULL,
    create_fingerprint  VARCHAR(64) NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at          TIMESTAMPTZ,
    deleted_by          UUID,
    CONSTRAINT settlements_pkey PRIMARY KEY (id),
    CONSTRAINT settlements_client_key_key UNIQUE (trip_id, created_by, client_key),
    CONSTRAINT settlements_trip_currency_fk FOREIGN KEY (trip_id, currency)
        REFERENCES trips (id, currency) ON DELETE CASCADE,
    CONSTRAINT settlements_from_fk FOREIGN KEY (trip_id, from_participant_id)
        REFERENCES trip_participants (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT settlements_to_fk FOREIGN KEY (trip_id, to_participant_id)
        REFERENCES trip_participants (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT settlements_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT settlements_deleted_by_fk FOREIGN KEY (deleted_by) REFERENCES users (id),
    CONSTRAINT settlements_parties_check CHECK (from_participant_id <> to_participant_id),
    CONSTRAINT settlements_amount_check CHECK (amount_minor BETWEEN 1 AND 99999999999),
    -- DATE also holds 'infinity', and years no client can write
    CONSTRAINT settlements_date_check CHECK (paid_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    CONSTRAINT settlements_note_check CHECK (btrim(note, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT settlements_fingerprint_check CHECK (create_fingerprint ~ '^[0-9a-f]{64}$'),
    CONSTRAINT settlements_deleted_check CHECK (num_nonnulls(deleted_at, deleted_by) IN (0, 2))
);

-- A trip's live settlements, newest first.
CREATE INDEX settlements_live_idx ON settlements (trip_id, paid_on DESC, created_at DESC, id)
    WHERE deleted_at IS NULL;

-- The references to the two participants.
CREATE INDEX settlements_trip_from_idx ON settlements (trip_id, from_participant_id);
CREATE INDEX settlements_trip_to_idx ON settlements (trip_id, to_participant_id);
