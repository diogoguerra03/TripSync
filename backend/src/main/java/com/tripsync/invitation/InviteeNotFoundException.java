package com.tripsync.invitation;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 404 problem+json {@code code: user_not_found}: nobody holds the username an owner tried to invite. The body is
 * fixed: it never repeats the username and says nothing about any other account.
 */
class InviteeNotFoundException extends ErrorResponseException {

    InviteeNotFoundException() {
        super(HttpStatus.NOT_FOUND, problem(), null);
    }

    private static ProblemDetail problem() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "User not found.");
        problem.setTitle("Not Found");
        problem.setProperty("code", "user_not_found");
        return problem;
    }
}
