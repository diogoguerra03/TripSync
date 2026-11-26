package com.tripsync.itinerary;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** 409 problem+json with a machine {@code code}. Only raised after the caller's membership was established. */
class ActivityConflictException extends ErrorResponseException {

    private ActivityConflictException(String code, String detail) {
        super(HttpStatus.CONFLICT, conflict(code, detail), null);
    }

    /** The version sent is not the stored one: somebody else changed the activity. */
    static ActivityConflictException changed() {
        return new ActivityConflictException("activity_changed", "This activity was changed in the meantime.");
    }

    static ActivityConflictException limitReached() {
        return new ActivityConflictException("activity_limit_reached", "This trip has reached its activity limit.");
    }

    /** The ids sent for reordering are not (any more) exactly the group's reorderable activities. */
    static ActivityConflictException itineraryChanged() {
        return new ActivityConflictException("itinerary_changed", "The activities of this group changed in the meantime.");
    }

    private static ProblemDetail conflict(String code, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        problem.setTitle("Conflict");
        problem.setProperty("code", code);
        return problem;
    }
}
