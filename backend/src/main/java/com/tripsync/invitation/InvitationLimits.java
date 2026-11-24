package com.tripsync.invitation;

import com.tripsync.trip.TripOwnership;

/** Business limits of owner-managed invitations. Constants, not properties: nothing needs to tune them yet. */
final class InvitationLimits {

    /** Lifetime of an invitation, counted from the moment it is created. A resend does NOT extend it. */
    static final int TTL_DAYS = 7;

    /** Invitations that may be PENDING (and not expired) at the same time in one trip. */
    static final int MAX_PENDING = 20;

    /**
     * Sends (creations AND accepted resends, any status of the invitation) in one trip within the last rolling
     * hour, counted over trip_invitation_sends.
     */
    static final int MAX_SENDS_PER_HOUR = 30;

    /** Minimum time between two sends of the same invitation (measured from its last_sent_at). */
    static final int RESEND_COOLDOWN_SECONDS = 60;

    /** Members a trip may have (owner included); a pending invitation does not reserve a seat. */
    static final int MAX_MEMBERS = TripOwnership.MEMBER_LIMIT;

    /** Rows returned by the owner's list (no pagination yet; newest first). */
    static final int LIST_LIMIT = 100;

    private InvitationLimits() {
    }
}
