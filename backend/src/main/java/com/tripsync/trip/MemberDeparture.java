package com.tripsync.trip;

import java.util.UUID;

/**
 * What the rest of the application does when someone stops being a member of a trip (left, or was removed).
 * The trip feature owns this port so that it never depends on the features that react (invitations).
 */
public interface MemberDeparture {

    /**
     * Called inside the transaction that deleted the member row, under the trip row lock: whatever it writes
     * commits or rolls back together with the removal.
     *
     * @param userId the immutable id of the account that departed
     * @param verifiedEmail the email Supabase confirmed for that account just now (normalized), or null when
     *     there is none to trust: the owner removed them, or verification was unavailable. Never users.email.
     */
    void memberDeparted(UUID tripId, UUID userId, String verifiedEmail);
}
