package com.tripsync.invitation;

import java.util.UUID;

/**
 * Where an invitation's notification intent is recorded. {@link #enqueue} is called INSIDE the transaction that
 * creates or resends the invitation (same connection), so the intent is stored atomically with it and rolls back
 * with it. It never calls a provider.
 */
public interface InvitationEmailQueue {

    /** Whether notifications are queued at all (false: {@link #enqueue} does nothing). */
    boolean enabled();

    /** Queues the notification of the invitation's latest send event; idempotent per send event. */
    void enqueue(UUID invitationId);

    /** Nothing is ever queued. */
    InvitationEmailQueue NONE = new InvitationEmailQueue() {
        @Override
        public boolean enabled() {
            return false;
        }

        @Override
        public void enqueue(UUID invitationId) {
        }
    };
}
