package com.tripsync.trip;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 400 problem+json raised by the service (the PATCH body can only be validated against the stored trip).
 * Same shape as ApiExceptionHandler's validation errors: {@code errors:[{field, message}]}. Messages never
 * contain the submitted value.
 */
class TripValidationException extends ErrorResponseException {

    TripValidationException(List<Map<String, String>> errors) {
        super(HttpStatus.BAD_REQUEST, problem("Validation failed."), null);
        getBody().setProperty("errors", errors);
    }

    private TripValidationException(String detail) {
        super(HttpStatus.BAD_REQUEST, problem(detail), null);
    }

    /** An empty body, or one with only unknown keys. */
    static TripValidationException noFields() {
        return new TripValidationException("No fields to update.");
    }

    private static ProblemDetail problem(String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, detail);
        problem.setTitle("Bad Request");
        return problem;
    }
}
