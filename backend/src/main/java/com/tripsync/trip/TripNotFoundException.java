package com.tripsync.trip;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 404 problem+json. Identical for a trip that does not exist and one the caller may not see, so the
 * response never reveals whether a trip id exists. No id or other value in the message.
 */
class TripNotFoundException extends ErrorResponseException {

    TripNotFoundException() {
        super(HttpStatus.NOT_FOUND, notFound(), null);
    }

    private static ProblemDetail notFound() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Trip not found.");
        problem.setTitle("Not Found");
        return problem;
    }
}
