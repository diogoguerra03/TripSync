-- Phase 12.4B: which suggestion proposals have been applied, so that a proposal is applied once and an exact retry
-- gets the first answer back instead of a second copy of the activities.
--
-- No proposal and no provider data is stored here: only ids, a hash of the request and the ids of the activities it
-- made. The proposal itself travels with the client, encrypted. Geoapify's terms are silent on caching, so nothing of
-- its answers is kept for suggestions nobody applied.
--
-- activity_ids is "s1:<uuid>,s3:<uuid>" and deliberately not a foreign key: deleting an activity later must not make
-- the proposal applicable again. Rows of a trip older than the longest proposal validity are removed by the next
-- application of that trip; deleting the trip removes them all.
--
-- Locking and deployment: a new, empty table; its foreign keys briefly block writes to trips and users while this
-- transaction runs. Purely additive: older instances ignore it.

CREATE TABLE suggestion_applications (
    proposal_id     UUID          NOT NULL,
    trip_id         UUID          NOT NULL,
    user_id         UUID          NOT NULL,
    idempotency_key UUID          NOT NULL,
    request_hash    VARCHAR(64)   NOT NULL,
    activity_ids    VARCHAR(1000) NOT NULL,
    applied_at      TIMESTAMPTZ   NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT suggestion_applications_pkey PRIMARY KEY (proposal_id),
    CONSTRAINT suggestion_applications_key_unique UNIQUE (trip_id, user_id, idempotency_key),
    CONSTRAINT suggestion_applications_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT suggestion_applications_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- For the cascade from users; the trip's is served by the unique constraint.
CREATE INDEX suggestion_applications_user_idx ON suggestion_applications (user_id);
