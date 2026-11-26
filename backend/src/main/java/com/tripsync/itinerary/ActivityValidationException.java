package com.tripsync.itinerary;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** 400 problem+json in the application's usual shape; messages are fixed texts and never repeat the input. */
class ActivityValidationException extends ErrorResponseException {

    private ActivityValidationException(String detail) {
        super(HttpStatus.BAD_REQUEST, problem(detail), null);
    }

    /** @param errors {field, message} pairs */
    ActivityValidationException(List<Map<String, String>> errors) {
        this("Validation failed.");
        getBody().setProperty("errors", errors.stream()
                .sorted(Comparator.comparing((Map<String, String> e) -> e.get("field"))
                        .thenComparing(e -> e.get("message")))
                .toList());
    }

    static ActivityValidationException malformedBody() {
        return new ActivityValidationException("Malformed request body.");
    }

    /** A PATCH with nothing but (at most) the version. */
    static ActivityValidationException noFields() {
        return new ActivityValidationException("No fields to update.");
    }

    private static ProblemDetail problem(String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, detail);
        problem.setTitle("Bad Request");
        return problem;
    }
}
