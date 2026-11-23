package com.tripsync.trip;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 403 problem+json for a caller who IS a member of the trip but lacks the role the operation needs
 * (a MEMBER trying an owner-only operation). Never used for non-members: they get the same 404 as for a
 * missing trip ({@link TripNotFoundException}), so a 403 only ever tells a member something they already
 * know. Generic message: no id, role or other value.
 */
class TripForbiddenException extends ErrorResponseException {

    TripForbiddenException() {
        super(HttpStatus.FORBIDDEN, forbidden(), null);
    }

    private static ProblemDetail forbidden() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.FORBIDDEN, "You do not have permission to do this.");
        problem.setTitle("Forbidden");
        return problem;
    }
}
