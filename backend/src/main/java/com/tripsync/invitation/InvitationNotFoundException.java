package com.tripsync.invitation;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 404 problem+json for an invitation id that does not exist IN THIS TRIP (an id of another trip is the same).
 * Only raised after the caller was proven to be the trip's owner, so it reveals nothing to outsiders. No id
 * or other value in the message.
 */
class InvitationNotFoundException extends ErrorResponseException {

    InvitationNotFoundException() {
        super(HttpStatus.NOT_FOUND, notFound(), null);
    }

    private static ProblemDetail notFound() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Invitation not found.");
        problem.setTitle("Not Found");
        return problem;
    }
}
