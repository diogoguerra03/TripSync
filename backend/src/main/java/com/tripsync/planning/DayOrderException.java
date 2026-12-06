package com.tripsync.planning;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** The refusals of a day-order request. Nothing of the request is repeated. */
class DayOrderException extends ErrorResponseException {

    private DayOrderException(HttpStatus status, String detail) {
        super(status, ProblemDetail.forStatusAndDetail(status, detail), null);
        getBody().setTitle(status.getReasonPhrase());
    }

    static DayOrderException malformedBody() {
        return new DayOrderException(HttpStatus.BAD_REQUEST, "Malformed request body.");
    }

    static DayOrderException invalid(String field, String message) {
        DayOrderException e = new DayOrderException(HttpStatus.BAD_REQUEST, "Validation failed.");
        e.getBody().setProperty("errors", List.of(Map.of("field", field, "message", message)));
        return e;
    }

    /** The same answer for the user's limit and the instance's. */
    static DayOrderException throttled(long retryAfterSeconds) {
        DayOrderException e = new DayOrderException(HttpStatus.TOO_MANY_REQUESTS,
                "Too many day-order requests. Try again later.");
        e.getBody().setProperty("code", "day_order_throttled");
        e.getHeaders().set("Retry-After", Long.toString(Math.max(1, retryAfterSeconds)));
        return e;
    }
}
