-- id is the identity provider's user id (JWT "sub"); intentionally no FK to auth.users and
-- no unique constraint on email (the provider owns email identity).
CREATE TABLE users (
    id           UUID         PRIMARY KEY,
    email        VARCHAR(320) NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);
