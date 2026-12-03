package com.tripsync.realtime;

import java.time.Duration;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** Refusals of a new stream, problem+json with {@code Retry-After}. The same text for either limit. */
final class RealtimeProblems {

    private RealtimeProblems() {
    }

    static ErrorResponseException limitReached(Duration retryAfter) {
        return refusal(HttpStatus.TOO_MANY_REQUESTS, "Too Many Requests", "Too many live connections. Try again later.",
                "realtime_limit_reached", retryAfter);
    }

    static ErrorResponseException unavailable(Duration retryAfter) {
        return refusal(HttpStatus.SERVICE_UNAVAILABLE, "Service Unavailable", "Live updates are not available.",
                "realtime_unavailable", retryAfter);
    }

    private static ErrorResponseException refusal(HttpStatus status, String title, String detail, String code,
            Duration retryAfter) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        problem.setProperty("code", code);
        ErrorResponseException refusal = new ErrorResponseException(status, problem, null);
        refusal.getHeaders().set("Retry-After", Long.toString(Math.max(1, retryAfter.toSeconds())));
        return refusal;
    }
}
