-- Phase 4.3D-B3: invitations may be bound to an immutable user id instead of an email.
--
-- An invitation has exactly one invitee identity: invitee_email (all invitations created so far, and every
-- invitation the application creates until B4) OR invitee_user_id. No username is stored here: a username can
-- change, the user id cannot; a username is only ever resolved for display.
--
-- Existing rows stay email-bound (no backfill). The V4 email CHECKs need no change: a CHECK passes when its
-- expression is NULL, so they constrain only rows that have an email.
--
-- Rolling deploy: invitee_user_id is nullable and the old INSERT (which names only invitee_email) still
-- satisfies the XOR constraint. Old code reading a user-bound row would see a null email, but no code writes
-- user-bound rows before B4, so deploy B3 (readers) everywhere before B4 (the writer) and do not roll B3 back
-- once user-bound rows exist.
--
-- No cascade on the user FK, like invited_by and accepted_by: the account-deletion policy must handle these rows.
-- Brief ACCESS EXCLUSIVE locks on a small table; the new constraint validates existing rows (all have an email).

ALTER TABLE trip_invitations ALTER COLUMN invitee_email DROP NOT NULL;

ALTER TABLE trip_invitations ADD COLUMN invitee_user_id UUID;

ALTER TABLE trip_invitations
    ADD CONSTRAINT trip_invitations_invitee_user_fk FOREIGN KEY (invitee_user_id) REFERENCES users (id);

ALTER TABLE trip_invitations
    ADD CONSTRAINT trip_invitations_one_invitee_check CHECK (num_nonnulls(invitee_email, invitee_user_id) = 1);

CREATE UNIQUE INDEX trip_invitations_one_pending_user_idx ON trip_invitations (trip_id, invitee_user_id)
    WHERE status = 'PENDING' AND invitee_user_id IS NOT NULL;

CREATE INDEX trip_invitations_pending_invitee_user_idx ON trip_invitations (invitee_user_id, created_at DESC, id)
    WHERE status = 'PENDING' AND invitee_user_id IS NOT NULL;
