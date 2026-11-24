package com.tripsync.auth;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 429 problem+json {@code code: verification_throttled} with {@code Retry-After} (whole seconds, at least 1):
 * the LOCAL throttle refused to start an email verification. The text is generic and identical for every cause
 * (per-user limit, global rate, global concurrency) and for every account, so it reveals neither whether an
 * account exists nor which limit was hit. Distinct from the 401/403/502/503 of genuine verification failures
 * ({@link EmailVerificationException}).
 */
public class VerificationThrottledException extends ErrorResponseException {

    public VerificationThrottledException(long retryAfterSeconds) {
        super(HttpStatus.TOO_MANY_REQUESTS, problem(), null);
        getHeaders().set("Retry-After", Long.toString(Math.max(1, retryAfterSeconds)));
    }

    private static ProblemDetail problem() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.TOO_MANY_REQUESTS,
                "Too many verification requests. Try again later.");
        problem.setTitle("Too Many Requests");
        problem.setProperty("code", "verification_throttled");
        return problem;
    }
}
