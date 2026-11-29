-- Phase 7.2: shared expenses, database foundations (no endpoint reads or writes any of it yet).
--
-- MONEY is a BIGINT count of the currency's minor unit (cents; whole yen for JPY), 1 .. 99999999999 for a single
-- amount. With at most 1000 live expenses and 1000 live settlements per trip (the application's limits) every sum
-- stays far below both the BIGINT range and 2^53, the largest integer JavaScript holds exactly.
--
-- CURRENCY is one per trip. Every expense repeats it and references (trips.id, trips.currency): the database so
-- guarantees that a record is in its trip's currency, and refuses to change a trip's currency while ANY record
-- exists, soft-deleted ones included. Existing trips get EUR. A constant default rewrites nothing.
--
-- PARTICIPANTS are the financial identities of a trip, with ids of their own: an account (user_id) or, later, a
-- guest known only by a name (guest_name), never both. A participant grants no access: trip_members alone does
-- that. Leaving or removal deletes the membership row and leaves the participant, so the history stays and a
-- rejoining account finds the same identity. Nothing is backfilled. Guests are not offered by any feature yet.
-- Linking a guest to an account is not designed: if that account already has a participant in the trip, the
-- unique (trip_id, user_id) refuses the link, and merging two identities would have to be decided first.
-- Ids are never updated by the application; the composite foreign keys also refuse it once a row is referenced.
--
-- EXPENSES are soft-deleted (deleted_at with deleted_by): the row, its shares, its currency and its client_key
-- stay. created_by and deleted_by are authenticated accounts, not participants; like activities.created_by they
-- have no cascade. client_key (unique per trip and creator) and create_fingerprint (SHA-256 of the original
-- creation request) are for idempotent creation; no later write touches them.
--
-- ALLOCATION: at commit every expense has 1 .. 50 shares that add up to exactly its amount (see the triggers
-- below). Soft-deleted expenses are held to it too.
--
-- Deleting a trip cascades to its participants, expenses and shares. Membership changes cascade to nothing here.
-- The two references to a participant have no cascade and are checked at COMMIT: the trip's cascade removes the
-- participants before it has reached the shares, which an immediate check would refuse. Deleting a participant who
-- is still referenced is refused all the same.
--
-- Locking and deployment: adding the columns and the unique constraint locks trips briefly (the index is built
-- while it is locked). Purely additive: older instances name their columns when writing trips, so they get the
-- default currency, and a trip they delete still takes its records with it. PostgreSQL 17 and 18: only
-- long-standing features.

ALTER TABLE trips
    ADD COLUMN currency     VARCHAR(3) NOT NULL DEFAULT 'EUR',
    ADD COLUMN budget_minor BIGINT,
    ADD CONSTRAINT trips_currency_check CHECK (currency IN ('EUR', 'USD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN',
        'CZK', 'CAD', 'AUD', 'BRL', 'JPY')),
    ADD CONSTRAINT trips_budget_check CHECK (budget_minor BETWEEN 1 AND 99999999999),
    -- target of the composite foreign keys of the financial records
    ADD CONSTRAINT trips_id_currency_key UNIQUE (id, currency);

CREATE TABLE trip_participants (
    id         UUID         NOT NULL DEFAULT gen_random_uuid(),
    trip_id    UUID         NOT NULL,
    user_id    UUID,
    guest_name VARCHAR(100),
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT trip_participants_pkey PRIMARY KEY (id),
    -- target of the composite foreign keys that keep every reference inside one trip
    CONSTRAINT trip_participants_trip_id_key UNIQUE (trip_id, id),
    -- one identity per account and trip; NULLs are distinct, so guests (even namesakes) are not limited by it
    CONSTRAINT trip_participants_trip_user_key UNIQUE (trip_id, user_id),
    CONSTRAINT trip_participants_identity_check CHECK (num_nonnulls(user_id, guest_name) = 1),
    CONSTRAINT trip_participants_guest_name_check CHECK (btrim(guest_name, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT trip_participants_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT trip_participants_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE expenses (
    id                 UUID        NOT NULL DEFAULT gen_random_uuid(),
    trip_id            UUID        NOT NULL,
    currency           VARCHAR(3)  NOT NULL,
    description        VARCHAR(100) NOT NULL,
    category           VARCHAR(20) NOT NULL,
    amount_minor       BIGINT      NOT NULL,
    expense_date       DATE        NOT NULL,
    payer_id           UUID        NOT NULL,
    split_method       VARCHAR(10) NOT NULL,
    notes              VARCHAR(500),
    created_by         UUID        NOT NULL,
    client_key         UUID        NOT NULL,
    create_fingerprint VARCHAR(64) NOT NULL,
    version            INTEGER     NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at         TIMESTAMPTZ,
    deleted_by         UUID,
    CONSTRAINT expenses_pkey PRIMARY KEY (id),
    CONSTRAINT expenses_trip_id_key UNIQUE (trip_id, id),
    CONSTRAINT expenses_client_key_key UNIQUE (trip_id, created_by, client_key),
    CONSTRAINT expenses_trip_currency_fk FOREIGN KEY (trip_id, currency)
        REFERENCES trips (id, currency) ON DELETE CASCADE,
    CONSTRAINT expenses_payer_fk FOREIGN KEY (trip_id, payer_id) REFERENCES trip_participants (trip_id, id)
        DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT expenses_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT expenses_deleted_by_fk FOREIGN KEY (deleted_by) REFERENCES users (id),
    CONSTRAINT expenses_description_check CHECK (btrim(description, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT expenses_notes_check CHECK (btrim(notes, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT expenses_category_check CHECK (category IN ('ACCOMMODATION', 'TRANSPORT', 'FOOD_AND_DRINK',
        'ACTIVITIES', 'SHOPPING', 'OTHER')),
    CONSTRAINT expenses_split_method_check CHECK (split_method IN ('EQUAL', 'EXACT')),
    CONSTRAINT expenses_amount_check CHECK (amount_minor BETWEEN 1 AND 99999999999),
    -- DATE also holds 'infinity', and years no client can write
    CONSTRAINT expenses_date_check CHECK (expense_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    CONSTRAINT expenses_fingerprint_check CHECK (create_fingerprint ~ '^[0-9a-f]{64}$'),
    CONSTRAINT expenses_version_check CHECK (version >= 0),
    CONSTRAINT expenses_deleted_check CHECK (num_nonnulls(deleted_at, deleted_by) IN (0, 2))
);

-- A trip's live expenses, newest first.
CREATE INDEX expenses_live_idx ON expenses (trip_id, expense_date DESC, created_at DESC, id)
    WHERE deleted_at IS NULL;

-- The reference to the payer.
CREATE INDEX expenses_trip_payer_idx ON expenses (trip_id, payer_id);

CREATE TABLE expense_shares (
    expense_id     UUID   NOT NULL,
    trip_id        UUID   NOT NULL,
    participant_id UUID   NOT NULL,
    share_minor    BIGINT NOT NULL,
    CONSTRAINT expense_shares_pkey PRIMARY KEY (expense_id, participant_id),
    CONSTRAINT expense_shares_expense_fk FOREIGN KEY (trip_id, expense_id)
        REFERENCES expenses (trip_id, id) ON DELETE CASCADE,
    CONSTRAINT expense_shares_participant_fk FOREIGN KEY (trip_id, participant_id)
        REFERENCES trip_participants (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT expense_shares_amount_check CHECK (share_minor BETWEEN 1 AND 99999999999)
);

CREATE INDEX expense_shares_trip_participant_idx ON expense_shares (trip_id, participant_id);

-- Allocation integrity. The check runs at COMMIT (deferred), so an expense and its shares can be written in any
-- order inside one transaction.
--
-- A deferred check alone is not enough: two transactions committing at once would each add up the shares without
-- seeing the other's. So the check first locks the expense row, and only then adds up, with a new statement that
-- (under READ COMMITTED) sees what was committed while it waited. FOR NO KEY UPDATE, not FOR UPDATE: every
-- transaction that inserted a share already holds a key-share lock on the row, through the foreign key, and two of
-- them asking for FOR UPDATE would deadlock. A stricter isolation level keeps the older snapshot after the wait, so
-- share and expense writes under one are refused (the application uses READ COMMITTED).
--
-- The application takes the trip row lock before any of this (trip first, then the expense), as for every write of
-- a trip. An expense that no longer exists (the trip's cascade) has nothing to check.
CREATE FUNCTION expense_allocation_check(checked UUID) RETURNS void
    LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    total     BIGINT;
    shares    BIGINT;
    allocated NUMERIC;
BEGIN
    SELECT amount_minor INTO total FROM expenses WHERE id = checked FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'expenses can only be written under READ COMMITTED'
            USING ERRCODE = 'feature_not_supported';
    END IF;
    SELECT count(*), coalesce(sum(share_minor), 0) INTO shares, allocated
        FROM expense_shares WHERE expense_id = checked;
    IF shares NOT BETWEEN 1 AND 50 OR allocated <> total THEN
        -- No amounts or ids in the message: it may reach a log.
        RAISE EXCEPTION 'the shares of an expense do not match it (expense_allocation_check)'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_allocation_check';
    END IF;
END
$$;

CREATE FUNCTION expense_allocation_on_expense() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    PERFORM expense_allocation_check(NEW.id);
    RETURN NULL;
END
$$;

CREATE FUNCTION expense_allocation_on_share() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM expense_allocation_check(OLD.expense_id);
    END IF;
    -- A share moved to another expense changes both.
    IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.expense_id <> OLD.expense_id) THEN
        PERFORM expense_allocation_check(NEW.expense_id);
    END IF;
    RETURN NULL;
END
$$;

-- TRUNCATE fires no row trigger and would leave expenses without shares.
CREATE FUNCTION expense_shares_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'expense_shares cannot be truncated' USING ERRCODE = 'feature_not_supported';
END
$$;

CREATE CONSTRAINT TRIGGER expenses_allocation_trigger
    AFTER INSERT OR UPDATE ON expenses
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION expense_allocation_on_expense();

CREATE CONSTRAINT TRIGGER expense_shares_allocation_trigger
    AFTER INSERT OR UPDATE OR DELETE ON expense_shares
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION expense_allocation_on_share();

CREATE TRIGGER expense_shares_no_truncate_trigger
    BEFORE TRUNCATE ON expense_shares
    FOR EACH STATEMENT EXECUTE FUNCTION expense_shares_no_truncate();
