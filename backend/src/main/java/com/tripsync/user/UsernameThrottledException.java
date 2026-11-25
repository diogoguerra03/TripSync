package com.tripsync.user;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 429 problem+json {@code code: username_throttled} with {@code Retry-After} (whole seconds, at least 1): the
 * local username-operation throttle refused the request. Distinct from {@code verification_throttled}. The text is
 * identical for the per-user and the global limit.
 */
public class UsernameThrottledException extends ErrorResponseException {

    public UsernameThrottledException(long retryAfterSeconds) {
        super(HttpStatus.TOO_MANY_REQUESTS, problem(), null);
        getHeaders().set("Retry-After", Long.toString(Math.max(1, retryAfterSeconds)));
    }

    private static ProblemDetail problem() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.TOO_MANY_REQUESTS,
                "Too many username requests. Try again later.");
        problem.setTitle("Too Many Requests");
        problem.setProperty("code", "username_throttled");
        return problem;
    }
}
