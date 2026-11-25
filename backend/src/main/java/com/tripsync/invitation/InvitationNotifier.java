package com.tripsync.invitation;

/**
 * Hook for delivering an invitation (email, push, ...). Phases 4.3B-1 to 4.3B-3 deliver NOTHING
 * ({@link NoopInvitationNotifier}); in particular a resend (4.3B-3) records the logical send (send event,
 * last_sent_at, cooldown and hourly accounting) and calls {@link #onInvitationResent}, but no email leaves the
 * system until a real notifier bean is installed. It is called by {@link InvitationService} AFTER the creating transaction
 * committed, never inside it, so a slow or failing sender can neither hold the trip lock nor roll the
 * invitation back; an exception it throws is swallowed and logged without any invitee data. A real sender
 * must therefore be at-most-once best effort or add its own outbox; it gets only ids and re-reads what it
 * needs. It is also called for a user-bound invitation, which has NO email: a sender must not look one up from
 * the user without a decision to do so.
 */
public interface InvitationNotifier {

    void onInvitationCreated(InvitationNotification notification);

    /**
     * An accepted resend, after its transaction committed (same guarantees as {@link #onInvitationCreated}:
     * ids only, failure swallowed and logged by class name, never called for a rejected or rolled-back resend).
     * Default: nothing, so existing implementations keep compiling and behaving as before.
     */
    default void onInvitationResent(InvitationNotification notification) {
    }
}
