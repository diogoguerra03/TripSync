package com.tripsync.invitation;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 409 problem+json with a machine-readable {@code code} property (new convention, invitation errors only).
 * Messages never contain the invitee's email or any id.
 */
class InvitationConflictException extends ErrorResponseException {

    private InvitationConflictException(String code, String detail) {
        super(HttpStatus.CONFLICT, problem(code, detail), null);
    }

    /** The invitee (by email or by user) is a current member of the trip. */
    static InvitationConflictException alreadyMember() {
        return new InvitationConflictException("already_member", "That person is already a member of this trip.");
    }

    static InvitationConflictException alreadyPending() {
        return new InvitationConflictException("already_pending", "An invitation to that email is already pending.");
    }

    /** Same code as {@link #alreadyPending()}, worded for an invitation by username. */
    static InvitationConflictException userAlreadyPending() {
        return new InvitationConflictException("already_pending", "An invitation to that user is already pending.");
    }

    static InvitationConflictException tripFull() {
        return new InvitationConflictException("trip_full", "The trip has reached its maximum number of members.");
    }

    /** Accepted, declined or expired invitations cannot be revoked. */
    static InvitationConflictException notPending() {
        return new InvitationConflictException("invitation_not_pending", "Only a pending invitation can be revoked.");
    }

    /** Only email invitations are "sent"; a user-bound invitation has no delivery to repeat. */
    static InvitationConflictException notResendable() {
        return new InvitationConflictException("invitation_not_resendable", "This invitation cannot be resent.");
    }

    /** The invitation changed under the caller (or a constraint refused the write); nothing was applied. */
    static InvitationConflictException stateChanged() {
        return new InvitationConflictException("invitation_state_changed",
                "The invitation changed while it was being processed. Please retry.");
    }

    private static ProblemDetail problem(String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        problem.setTitle("Conflict");
        problem.setProperty("code", code);
        return problem;
    }
}
