package com.tripsync.invitation;

import com.tripsync.trip.TripOwnership;

/** Business limits of owner-managed invitations. Constants, not properties: nothing needs to tune them yet. */
final class InvitationLimits {

    /** Lifetime of an invitation, counted from the moment it is created (a future resend restarts it). */
    static final int TTL_DAYS = 7;

    /** Invitations that may be PENDING (and not expired) at the same time in one trip. */
    static final int MAX_PENDING = 20;

    /** Invitations sent (created, any final status) in one trip within the last hour. */
    static final int MAX_SENDS_PER_HOUR = 30;

    /** Members a trip may have (owner included); a pending invitation does not reserve a seat. */
    static final int MAX_MEMBERS = TripOwnership.MEMBER_LIMIT;

    /** Rows returned by the owner's list (no pagination yet; newest first). */
    static final int LIST_LIMIT = 100;

    private InvitationLimits() {
    }
}
