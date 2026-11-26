package com.tripsync.trip;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** 409 problem+json: the operation is valid for the caller but not for the current state of the trip. */
class TripConflictException extends ErrorResponseException {

    private TripConflictException(String detail) {
        super(HttpStatus.CONFLICT, conflict(detail), null);
    }

    /** The owner's membership is the trip's anchor: only a transfer or the trip's deletion moves it. */
    static TripConflictException ownerCannotBeRemoved() {
        return new TripConflictException("The trip owner cannot be removed.");
    }

    static TripConflictException ownerCannotLeave() {
        return new TripConflictException("The trip owner cannot leave the trip.");
    }

    /** Ownership transfer to the current owner. The {@code code} lets a client tell it apart. */
    static TripConflictException targetAlreadyOwner() {
        TripConflictException conflict = new TripConflictException("This user is already the trip owner.");
        conflict.getBody().setProperty("code", "target_already_owner");
        return conflict;
    }

    private static ProblemDetail conflict(String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        problem.setTitle("Conflict");
        return problem;
    }
}
