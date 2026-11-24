package com.tripsync.invitation;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 429 problem+json with a {@code code} property. The hourly limit carries a {@code Retry-After} header (whole
 * seconds, at least 1, until the send event that blocks the caller leaves the one-hour window, so that the count
 * is below the cap again); the resend cooldown carries one too (whole seconds until last_sent_at + 60 s, at least
 * 1). Both are computed from the database clock. The pending-invitation
 * limit has no Retry-After: it is freed by an owner action (revoke) or by expiry, not by a fixed delay.
 */
class InvitationLimitException extends ErrorResponseException {

    private InvitationLimitException(String code, String detail) {
        super(HttpStatus.TOO_MANY_REQUESTS, problem(code, detail), null);
    }

    static InvitationLimitException pendingLimit() {
        return new InvitationLimitException("pending_limit_reached",
                "This trip has too many pending invitations. Revoke one or wait for it to expire.");
    }

    static InvitationLimitException hourlyLimit(long retryAfterSeconds) {
        InvitationLimitException e = new InvitationLimitException("hourly_limit_reached",
                "Too many invitations were sent for this trip recently. Try again later.");
        e.getHeaders().set("Retry-After", Long.toString(Math.max(1, retryAfterSeconds)));
        return e;
    }

    /** The invitation was sent less than {@link InvitationLimits#RESEND_COOLDOWN_SECONDS} seconds ago. */
    static InvitationLimitException resendCooldown(long retryAfterSeconds) {
        InvitationLimitException e = new InvitationLimitException("resend_cooldown",
                "This invitation was sent recently. Try again later.");
        e.getHeaders().set("Retry-After", Long.toString(Math.max(1, retryAfterSeconds)));
        return e;
    }

    private static ProblemDetail problem(String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.TOO_MANY_REQUESTS, detail);
        problem.setTitle("Too Many Requests");
        problem.setProperty("code", code);
        return problem;
    }
}
