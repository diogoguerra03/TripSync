package com.tripsync.invitation;

/**
 * Hook for delivering a new invitation (email, push, ...). Phase 4.3B-1 delivers nothing
 * ({@link NoopInvitationNotifier}). It is called by {@link InvitationService} AFTER the creating transaction
 * committed, never inside it, so a slow or failing sender can neither hold the trip lock nor roll the
 * invitation back; an exception it throws is swallowed and logged without any invitee data. A real sender
 * must therefore be at-most-once best effort or add its own outbox; it gets only ids and re-reads what it
 * needs.
 */
public interface InvitationNotifier {

    void onInvitationCreated(InvitationNotification notification);
}
