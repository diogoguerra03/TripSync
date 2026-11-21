-- A trip belongs to exactly one owner. Dates are calendar dates (no time zone). The application
-- validates and normalises input; the CHECK constraints are the last line of defence.
CREATE TABLE trips (
    id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id            UUID          NOT NULL REFERENCES users (id),
    name                VARCHAR(100)  NOT NULL,
    destination_city    VARCHAR(100)  NOT NULL,
    destination_country VARCHAR(2)    NOT NULL,
    start_date          DATE          NOT NULL,
    end_date            DATE          NOT NULL,
    description         VARCHAR(2000),
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT trips_dates_ordered CHECK (end_date >= start_date),
    CONSTRAINT trips_country_iso2 CHECK (destination_country ~ '^[A-Z]{2}$'),
    CONSTRAINT trips_text_not_blank CHECK (
        btrim(name) <> '' AND btrim(destination_city) <> '' AND (description IS NULL OR btrim(description) <> ''))
);

-- "My trips" lists by owner ordered by start date; id makes the order total.
CREATE INDEX trips_owner_start_idx ON trips (owner_id, start_date, id);
