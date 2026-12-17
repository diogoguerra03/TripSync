-- Transactional email outbox (phase 13). One row per invitation notification, written in the SAME transaction as the
-- invitation send event it announces, so an email is either queued together with the invitation or not at all.
-- The worker (com.tripsync.email.EmailOutboxWorker) delivers rows asynchronously through the provider.
--
-- Status machine (no HTTP call is ever made inside a database transaction):
--   PENDING   waiting for next_attempt_at.
--   SENDING   claimed by a worker (FOR UPDATE SKIP LOCKED) for claimed_until. dispatched_at is set immediately before
--             the provider request, so a SENDING row that is stale WITHOUT dispatched_at provably sent nothing (back to
--             PENDING), and one WITH it has an unknown outcome (UNCERTAIN, never retried automatically).
--   ACCEPTED  the provider answered 2xx. This is "accepted for delivery", NOT "delivered": no webhook is consumed.
--   UNCERTAIN the outcome is ambiguous (read timeout, 5xx, connection lost after the request, worker died mid-request).
--             Not retried: the provider documents no idempotency key, so a retry could send the email twice.
--   FAILED    the provider refused it for good, or bounded retries ran out.
--   SKIPPED   not sent on purpose: the invitation is no longer open, the recipient has no address, a limit applies.
--
-- send_id is UNIQUE: one notification per send event (creation or resend), however often the enqueue is repeated.
-- recipient_hash is the SHA-256 of the normalized recipient address, kept only to rate-limit one recipient across
-- trips; the address itself is never stored here (it is read from the invitation or the user at send time).
-- Both foreign keys cascade: the outbox follows its invitation (and so its trip).

CREATE TABLE email_outbox (
    id                  UUID         NOT NULL DEFAULT gen_random_uuid(),
    kind                VARCHAR(20)  NOT NULL DEFAULT 'INVITATION',
    invitation_id       UUID         NOT NULL,
    send_id             UUID         NOT NULL,
    status              VARCHAR(10)  NOT NULL DEFAULT 'PENDING',
    attempts            INTEGER      NOT NULL DEFAULT 0,
    next_attempt_at     TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp(),
    claimed_until       TIMESTAMPTZ,
    dispatched_at       TIMESTAMPTZ,
    recipient_hash      CHAR(64),
    provider_message_id VARCHAR(200),
    result_code         VARCHAR(40),
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp(),
    completed_at        TIMESTAMPTZ,
    CONSTRAINT email_outbox_pkey PRIMARY KEY (id),
    CONSTRAINT email_outbox_send_key UNIQUE (send_id),
    CONSTRAINT email_outbox_invitation_fk FOREIGN KEY (invitation_id) REFERENCES trip_invitations (id) ON DELETE CASCADE,
    CONSTRAINT email_outbox_send_fk FOREIGN KEY (send_id) REFERENCES trip_invitation_sends (id) ON DELETE CASCADE,
    CONSTRAINT email_outbox_kind_check CHECK (kind IN ('INVITATION')),
    CONSTRAINT email_outbox_status_check
        CHECK (status IN ('PENDING', 'SENDING', 'ACCEPTED', 'UNCERTAIN', 'FAILED', 'SKIPPED')),
    CONSTRAINT email_outbox_attempts_check CHECK (attempts >= 0),
    CONSTRAINT email_outbox_claim_check CHECK ((status = 'SENDING') = (claimed_until IS NOT NULL)),
    CONSTRAINT email_outbox_completed_check
        CHECK ((status IN ('ACCEPTED', 'UNCERTAIN', 'FAILED', 'SKIPPED')) = (completed_at IS NOT NULL))
);

-- The worker's poll: only PENDING rows are indexed, so an idle outbox costs one empty index probe.
CREATE INDEX email_outbox_due_idx ON email_outbox (next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX email_outbox_claimed_idx ON email_outbox (claimed_until) WHERE status = 'SENDING';
CREATE INDEX email_outbox_recipient_idx ON email_outbox (recipient_hash, dispatched_at) WHERE dispatched_at IS NOT NULL;
CREATE INDEX email_outbox_invitation_idx ON email_outbox (invitation_id);
CREATE INDEX email_outbox_completed_idx ON email_outbox (completed_at) WHERE completed_at IS NOT NULL;

-- The daily budget of application emails, per UTC day. It lives in the database so it survives restarts and is shared by
-- every instance; the worker reserves one unit with a single atomic upsert before each provider request. It counts only
-- what THIS application sends: Supabase authentication emails go through the same provider account independently.
CREATE TABLE email_daily_budget (
    day  DATE    NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT email_daily_budget_pkey PRIMARY KEY (day),
    CONSTRAINT email_daily_budget_used_check CHECK (used >= 0)
);
