package com.tripsync.invitation;

import com.tripsync.trip.MemberDeparture;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * A departed member must not come back through an invitation that already existed. Two measures, both in the
 * removal's transaction:
 * <ol>
 *   <li>record the departure: from then on every invitation of this trip created at or before it counts as
 *       REVOKED for this account, whatever it is bound to (see {@link InvitationRepository});</li>
 *   <li>revoke now what is certainly this account's: bound to its user id, or to the verified email it has just
 *       proven (leaving only). users.email is never used, so no other person's invitation is matched.</li>
 * </ol>
 * No send event and no notification. A new invitation, created afterwards, works.
 */
@Component
@Transactional(propagation = Propagation.MANDATORY)
class DepartedMemberInvitations implements MemberDeparture {

    private final InvitationRepository invitations;

    DepartedMemberInvitations(InvitationRepository invitations) {
        this.invitations = invitations;
    }

    @Override
    public void memberDeparted(UUID tripId, UUID userId, String verifiedEmail) {
        invitations.recordDeparture(tripId, userId);
        invitations.revokeOtherPendingFor(tripId, verifiedEmail, userId);
    }
}
