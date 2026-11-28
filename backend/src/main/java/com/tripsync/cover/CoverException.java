package com.tripsync.cover;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * The refusals of the cover endpoints, as problem+json. Texts are fixed: they never repeat what was sent and never
 * say anything the provider said. A photograph that cannot be had is never a 404, which means the TRIP is not there.
 *
 * <pre>
 * 400                                      invalid request (errors: [{field, message}]) or malformed body
 * 409 cover_photo_unavailable              the chosen photograph can no longer be chosen
 * 429 cover_search_throttled + Retry-After        this user's own limit (search or choice)
 * 503 cover_busy + Retry-After                    too many requests to the provider in flight: try again shortly
 * 503 cover_search_quota_exhausted + Retry-After  the application's or the provider's hourly limit
 * 503 cover_unavailable                           not configured, or the provider gave no usable answer
 * </pre>
 */
class CoverException extends ErrorResponseException {

    private CoverException(HttpStatus status, String code, String detail) {
        super(status, ProblemDetail.forStatusAndDetail(status, detail), null);
        getBody().setTitle(status.getReasonPhrase());
        if (code != null) {
            getBody().setProperty("code", code);
        }
    }

    static CoverException invalid(String field, String message) {
        CoverException e = new CoverException(HttpStatus.BAD_REQUEST, null, "Validation failed.");
        e.getBody().setProperty("errors", List.of(Map.of("field", field, "message", message)));
        return e;
    }

    static CoverException malformedBody() {
        return new CoverException(HttpStatus.BAD_REQUEST, null, "Malformed request body.");
    }

    static CoverException photoUnavailable() {
        return new CoverException(HttpStatus.CONFLICT, "cover_photo_unavailable",
                "That photo can't be used any more. Choose another one.");
    }

    static CoverException throttled(long retryAfterSeconds) {
        return retry(new CoverException(HttpStatus.TOO_MANY_REQUESTS, "cover_search_throttled",
                "Too many cover photo requests. Try again later."), retryAfterSeconds);
    }

    static CoverException busy(long retryAfterSeconds) {
        return retry(new CoverException(HttpStatus.SERVICE_UNAVAILABLE, "cover_busy",
                "Cover photos are busy. Try again shortly."), retryAfterSeconds);
    }

    static CoverException quotaExhausted(long retryAfterSeconds) {
        return retry(new CoverException(HttpStatus.SERVICE_UNAVAILABLE, "cover_search_quota_exhausted",
                "Cover photos have reached their hourly limit. Try again later."), retryAfterSeconds);
    }

    static CoverException unavailable() {
        return new CoverException(HttpStatus.SERVICE_UNAVAILABLE, "cover_unavailable",
                "Cover photos are unavailable right now.");
    }

    private static CoverException retry(CoverException e, long seconds) {
        e.getHeaders().set("Retry-After", Long.toString(Math.max(1, seconds)));
        return e;
    }
}
