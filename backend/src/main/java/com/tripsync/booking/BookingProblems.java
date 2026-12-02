package com.tripsync.booking;

import java.util.Comparator;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * The refusals of the booking routes, as problem+json with fixed texts that never repeat the input: not the rejected
 * value, not a title, a reference, a link or a note. Raised after the caller's membership was established (except for
 * a body that cannot be read). The 404 of a trip and the 403 are the trip feature's own.
 *
 * <p>Unlike the checklist routes, a body that parses but breaks a rule is 422 {@code validation_failed} with
 * {@code errors: [{field, code, message}]}; only a body that is not a JSON object (or is too large, or repeats a
 * property) is 400.
 */
final class BookingProblems {

    private BookingProblems() {
    }

    static ErrorResponseException invalid(List<Issue> issues) {
        ErrorResponseException problem = problem(HttpStatus.UNPROCESSABLE_ENTITY, "Unprocessable Content",
                "validation_failed", "Validation failed.");
        problem.getBody().setProperty("errors", issues.stream()
                .sorted(Comparator.comparing(Issue::field).thenComparing(Issue::code))
                .toList());
        return problem;
    }

    static ErrorResponseException malformedBody() {
        return problem(HttpStatus.BAD_REQUEST, "Bad Request", null, "Malformed request body.");
    }

    static ErrorResponseException bookingNotFound() {
        return problem(HttpStatus.NOT_FOUND, "Not Found", "booking_not_found", "Booking not found.");
    }

    /** The version sent is not the booking's; {@code current} is what the booking is now. */
    static ErrorResponseException bookingChanged(BookingResponses.Booking current) {
        ErrorResponseException problem = conflict("booking_changed", "This booking was changed in the meantime.");
        problem.getBody().setProperty("current", current);
        return problem;
    }

    static ErrorResponseException bookingLimit() {
        return conflict("booking_limit_reached", "This trip has reached its limit of bookings.");
    }

    private static ErrorResponseException conflict(String code, String detail) {
        return problem(HttpStatus.CONFLICT, "Conflict", code, detail);
    }

    private static ErrorResponseException problem(HttpStatus status, String title, String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setTitle(title);
        if (code != null) {
            body.setProperty("code", code);
        }
        return new ErrorResponseException(status, body, null);
    }
}
