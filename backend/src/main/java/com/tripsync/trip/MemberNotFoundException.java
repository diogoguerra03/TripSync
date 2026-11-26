package com.tripsync.trip;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 404 problem+json for a user that is not a member of a trip the caller (its owner) can see. Only raised
 * after the caller's own access was established, so it reveals nothing to outsiders. The {@code code}
 * lets a client tell it apart from the 404 of a missing trip.
 */
class MemberNotFoundException extends ErrorResponseException {

    MemberNotFoundException() {
        super(HttpStatus.NOT_FOUND, notFound(), null);
    }

    private static ProblemDetail notFound() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Member not found.");
        problem.setTitle("Not Found");
        problem.setProperty("code", "member_not_found");
        return problem;
    }
}
