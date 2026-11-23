-- Trip invitations (phase 4.3B-1: persistence and owner management). One row per invitation of one email to
-- one trip. No token exists yet: this phase has no invitee-facing flow, no email delivery and nothing that
-- could be "accepted"; the table is shaped so that accept/decline/resend (4.3B-2) need no new migration for
-- their state transitions.
--
-- Email: invitee_email is stored NORMALIZED. The application normalizes (trim, Unicode NFC, lower-case with
-- Locale.ROOT, NFC again) before every write and compares only normalized values. The database CHECKs below
-- are deliberately limited to rules that do not depend on a locale or collation (length, ASCII whitespace,
-- exactly one '@' with non-empty sides, no ASCII upper-case letters); Unicode-aware rules (non-ASCII
-- case folding, NFC, format/control code points) are the application's job. The "no leading/trailing
-- whitespace" and "no whitespace" rules are the same CHECK: a value without any ASCII whitespace has none
-- at either end.
--
-- Status and lazy expiry. status is one of PENDING, ACCEPTED, DECLINED, REVOKED, EXPIRED. A PENDING row whose
-- expires_at has passed is "expired" in the API from that instant on (derived on read: PENDING and
-- expires_at <= clock_timestamp() is reported as EXPIRED; reads never write). The row is only stored as
-- EXPIRED lazily, by the next write that touches the trip, always UNDER THE TRIP ROW LOCK:
--   UPDATE ... SET status = 'EXPIRED', responded_at = expires_at WHERE status = 'PENDING' AND expires_at <= clock_timestamp()
-- That statement frees the partial unique index slot, so the same email can be invited again. No scheduler
-- or background job is needed. responded_at := expires_at satisfies responded_at >= created_at because
-- expires_at > last_sent_at >= created_at (both CHECKs below).
--
-- Revocation sets status = 'REVOKED' and responded_at = GREATEST(clock_timestamp(), created_at). clock_timestamp()
-- (the wall clock, not now(), which is the transaction START time) is what makes responded_at >= created_at
-- hold even when an invitation is created and revoked inside one transaction (as tests do); GREATEST guards
-- against a backwards clock step between two writers. created_at/last_sent_at of a new row are one and the
-- same instant, taken once per INSERT by the application.
--
-- CHECKs (named so tests and logs can tell them apart):
--   last_sent_at >= created_at; expires_at > last_sent_at (a resend must also extend expires_at);
--   (status = 'PENDING') = (responded_at IS NULL): exactly the open invitations have no response time;
--   responded_at >= created_at; (status = 'ACCEPTED') = (accepted_by IS NOT NULL).
--
-- Indexes: at most ONE PENDING invitation per (trip, email) (partial unique, also what the INSERT ... ON
-- CONFLICT of the application infers); (trip_id, last_sent_at DESC) serves the owner's list and the
-- sends-per-hour count; (invitee_email, created_at DESC, id) WHERE PENDING is groundwork for the future
-- invitee-side list ("my invitations") and is not used by any query in this phase.
--
-- Locking: every write of an invitation of a trip first takes the TRIP ROW lock (SELECT ... FOR UPDATE),
-- then the invitation row, then (4.3B-2: accept) member rows. Same order everywhere, so no deadlocks; it
-- also serialises per-trip counting (pending cap, hourly cap, member cap) without table locks.
--
-- Referential integrity: deleting a trip deletes its invitations (ON DELETE CASCADE). The user foreign keys
-- (invited_by, accepted_by) have NO cascade: an account that sent or accepted invitations cannot simply be
-- deleted; the account-deletion policy (anonymise vs delete) is a later decision and must handle these rows
-- explicitly. Terminal rows (ACCEPTED/DECLINED/REVOKED/EXPIRED) are kept as history; they also count towards
-- the hourly send limit while inside the window.
--
-- Concurrency and DDL: this is a brand-new table, so no LOCK TABLE is needed (nothing else can reference it
-- yet); the file runs in one Flyway transaction. PostgreSQL 17 (docker-compose.yml and the Testcontainers
-- fallback pin postgres:17-alpine) and 18: reviewed. Only long-standing features are used (gen_random_uuid()
-- is built in since 13, partial and unique indexes, CHECK, ON DELETE CASCADE); nothing is PostgreSQL 18-specific.

CREATE TABLE trip_invitations (
    id            UUID         NOT NULL DEFAULT gen_random_uuid(),
    trip_id       UUID         NOT NULL,
    invitee_email VARCHAR(320) NOT NULL,
    invited_by    UUID         NOT NULL,
    status        VARCHAR(10)  NOT NULL DEFAULT 'PENDING',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    last_sent_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    expires_at    TIMESTAMPTZ  NOT NULL,
    responded_at  TIMESTAMPTZ,
    accepted_by   UUID,
    CONSTRAINT trip_invitations_pkey PRIMARY KEY (id),
    CONSTRAINT trip_invitations_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT trip_invitations_invited_by_fk FOREIGN KEY (invited_by) REFERENCES users (id),
    CONSTRAINT trip_invitations_accepted_by_fk FOREIGN KEY (accepted_by) REFERENCES users (id),
    CONSTRAINT trip_invitations_status_check
        CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED')),
    CONSTRAINT trip_invitations_email_length_check CHECK (char_length(invitee_email) BETWEEN 3 AND 320),
    CONSTRAINT trip_invitations_email_whitespace_check CHECK (invitee_email !~ '[ \t\n\r\f\v]'),
    CONSTRAINT trip_invitations_email_at_check CHECK (
        char_length(invitee_email) - char_length(replace(invitee_email, '@', '')) = 1
        AND position('@' IN invitee_email) > 1
        AND position('@' IN invitee_email) < char_length(invitee_email)),
    CONSTRAINT trip_invitations_email_lowercase_check CHECK (invitee_email !~ '[A-Z]'),
    CONSTRAINT trip_invitations_sent_after_created_check CHECK (last_sent_at >= created_at),
    CONSTRAINT trip_invitations_expiry_check CHECK (expires_at > last_sent_at),
    CONSTRAINT trip_invitations_pending_response_check CHECK ((status = 'PENDING') = (responded_at IS NULL)),
    CONSTRAINT trip_invitations_responded_after_created_check
        CHECK (responded_at IS NULL OR responded_at >= created_at),
    CONSTRAINT trip_invitations_accepted_by_check CHECK ((status = 'ACCEPTED') = (accepted_by IS NOT NULL))
);

CREATE UNIQUE INDEX trip_invitations_one_pending_idx ON trip_invitations (trip_id, invitee_email)
    WHERE status = 'PENDING';

CREATE INDEX trip_invitations_trip_sent_idx ON trip_invitations (trip_id, last_sent_at DESC);

CREATE INDEX trip_invitations_pending_invitee_idx ON trip_invitations (invitee_email, created_at DESC, id)
    WHERE status = 'PENDING';
