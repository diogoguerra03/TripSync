package com.tripsync.invitation;

import java.util.UUID;

/** An invitation row read FOR UPDATE: what the accept/decline decision needs, as of the lock. */
record LockedInvitation(UUID id, UUID tripId, InvitationStatus stored, boolean expired, UUID acceptedBy) {

    /** PENDING past its expiry is EXPIRED. */
    InvitationStatus effective() {
        return stored == InvitationStatus.PENDING && expired ? InvitationStatus.EXPIRED : stored;
    }
}
