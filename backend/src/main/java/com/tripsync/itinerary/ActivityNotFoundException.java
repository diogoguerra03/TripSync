package com.tripsync.itinerary;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 404 {@code activity_not_found}: no such activity IN THIS TRIP, which is the answer for an unknown id and for an
 * activity of another trip alike. Only raised after the caller's membership of the trip was established.
 */
class ActivityNotFoundException extends ErrorResponseException {

    ActivityNotFoundException() {
        super(HttpStatus.NOT_FOUND, notFound(), null);
    }

    private static ProblemDetail notFound() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Activity not found.");
        problem.setTitle("Not Found");
        problem.setProperty("code", "activity_not_found");
        return problem;
    }
}
