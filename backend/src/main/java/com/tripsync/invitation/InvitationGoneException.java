package com.tripsync.invitation;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 410 problem+json with a machine-readable {@code code}: the invitation EXISTS for the caller (verified email or
 * bound user id) but can no longer be accepted/declined. One scheme for every terminal state: 410 Gone with code
 * invitation_expired | invitation_revoked | invitation_declined | invitation_already_used. (409 is kept for
 * conflicts on the trip, e.g. trip_full, and for invitation_state_changed.) Only ever raised for the caller's
 * own invitation, so the code reveals nothing to a third party. No id, email or trip data in the message.
 */
class InvitationGoneException extends ErrorResponseException {

    private InvitationGoneException(String code, String detail) {
        super(HttpStatus.GONE, problem(code, detail), null);
    }

    static InvitationGoneException expired() {
        return new InvitationGoneException("invitation_expired", "This invitation has expired.");
    }

    static InvitationGoneException revoked() {
        return new InvitationGoneException("invitation_revoked", "This invitation was revoked.");
    }

    static InvitationGoneException declined() {
        return new InvitationGoneException("invitation_declined", "This invitation was declined.");
    }

    /** Accepted already and the membership no longer exists (left/removed), or accepted by another account. */
    static InvitationGoneException alreadyUsed() {
        return new InvitationGoneException("invitation_already_used", "This invitation was already used.");
    }

    private static ProblemDetail problem(String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.GONE, detail);
        problem.setTitle("Gone");
        problem.setProperty("code", code);
        return problem;
    }
}
