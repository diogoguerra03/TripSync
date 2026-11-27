package com.tripsync.places;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * The refusals of a search, as problem+json. Texts are fixed: they never repeat what was typed and never say
 * anything the provider said.
 *
 * <pre>
 * 400                                      invalid request (errors: [{field, message}]) or malformed body
 * 429 place_search_throttled + Retry-After         this user's own limit
 * 503 place_search_busy + Retry-After              everyone's per-second or in-flight limit: try again shortly
 * 503 place_search_quota_exhausted + Retry-After   the application's daily budget is used up
 * 503 place_search_unavailable                     not configured, or the provider gave no usable answer
 * </pre>
 */
class PlaceSearchException extends ErrorResponseException {

    private PlaceSearchException(HttpStatus status, String code, String detail) {
        super(status, ProblemDetail.forStatusAndDetail(status, detail), null);
        getBody().setTitle(status.getReasonPhrase());
        if (code != null) {
            getBody().setProperty("code", code);
        }
    }

    static PlaceSearchException invalid(String field, String message) {
        PlaceSearchException e = new PlaceSearchException(HttpStatus.BAD_REQUEST, null, "Validation failed.");
        e.getBody().setProperty("errors", List.of(Map.of("field", field, "message", message)));
        return e;
    }

    static PlaceSearchException malformedBody() {
        return new PlaceSearchException(HttpStatus.BAD_REQUEST, null, "Malformed request body.");
    }

    static PlaceSearchException throttled(long retryAfterSeconds) {
        return retry(new PlaceSearchException(HttpStatus.TOO_MANY_REQUESTS, "place_search_throttled",
                "Too many place searches. Try again later."), retryAfterSeconds);
    }

    static PlaceSearchException busy(long retryAfterSeconds) {
        return retry(new PlaceSearchException(HttpStatus.SERVICE_UNAVAILABLE, "place_search_busy",
                "Place search is busy. Try again shortly."), retryAfterSeconds);
    }

    static PlaceSearchException quotaExhausted(long retryAfterSeconds) {
        return retry(new PlaceSearchException(HttpStatus.SERVICE_UNAVAILABLE, "place_search_quota_exhausted",
                "Place search has reached its daily limit. You can still type the location."), retryAfterSeconds);
    }

    static PlaceSearchException unavailable() {
        return new PlaceSearchException(HttpStatus.SERVICE_UNAVAILABLE, "place_search_unavailable",
                "Place search is unavailable. You can still type the location.");
    }

    private static PlaceSearchException retry(PlaceSearchException e, long seconds) {
        e.getHeaders().set("Retry-After", Long.toString(Math.max(1, seconds)));
        return e;
    }
}
