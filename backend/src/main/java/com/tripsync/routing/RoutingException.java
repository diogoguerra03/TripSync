package com.tripsync.routing;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** The refusals of a whole route request. A leg that fails is a leg status, not one of these. */
class RoutingException extends ErrorResponseException {

    private RoutingException(HttpStatus status, String code, String detail) {
        super(status, ProblemDetail.forStatusAndDetail(status, detail), null);
        getBody().setTitle(status.getReasonPhrase());
        if (code != null) {
            getBody().setProperty("code", code);
        }
    }

    static RoutingException invalid(String field, String message) {
        RoutingException e = new RoutingException(HttpStatus.BAD_REQUEST, null, "Validation failed.");
        e.getBody().setProperty("errors", List.of(Map.of("field", field, "message", message)));
        return e;
    }

    static RoutingException malformedBody() {
        return new RoutingException(HttpStatus.BAD_REQUEST, null, "Malformed request body.");
    }

    static RoutingException throttled(long retryAfterSeconds) {
        return retry(new RoutingException(HttpStatus.TOO_MANY_REQUESTS, "routing_throttled",
                "Too many route requests. Try again later."), retryAfterSeconds);
    }

    static RoutingException busy(long retryAfterSeconds) {
        return retry(new RoutingException(HttpStatus.SERVICE_UNAVAILABLE, "routing_busy",
                "Routing is busy. Try again shortly."), retryAfterSeconds);
    }

    static RoutingException unavailable() {
        return new RoutingException(HttpStatus.SERVICE_UNAVAILABLE, "routing_unavailable", "Routing is unavailable.");
    }

    static RoutingException dayTooLong(int maxActivities) {
        return new RoutingException(HttpStatus.UNPROCESSABLE_CONTENT, "route_day_too_long",
                "Routes are calculated for days of at most " + maxActivities + " activities.");
    }

    static RoutingException itineraryChanged() {
        return new RoutingException(HttpStatus.CONFLICT, "itinerary_changed",
                "The itinerary changed while the routes were being calculated. Ask again.");
    }

    private static RoutingException retry(RoutingException e, long seconds) {
        e.getHeaders().set("Retry-After", Long.toString(Math.max(1, seconds)));
        return e;
    }
}
