package com.tripsync.invitation;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * 400 problem+json for the invitation inputs that are validated by the service (after authorization, so the
 * details never reach a non-owner). Same shape as the MVC validation errors: {@code errors:[{field, message}]}.
 * Messages are fixed texts; they never contain what the client sent.
 */
class InvitationValidationException extends ErrorResponseException {

    private InvitationValidationException(String detail, List<Map<String, String>> errors) {
        super(HttpStatus.BAD_REQUEST, problem(detail, errors), null);
    }

    static InvitationValidationException field(String field, String message) {
        return new InvitationValidationException("Validation failed.", List.of(Map.of("field", field, "message", message)));
    }

    static InvitationValidationException malformedBody() {
        return new InvitationValidationException("Malformed request body.", null);
    }

    private static ProblemDetail problem(String detail, List<Map<String, String>> errors) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, detail);
        problem.setTitle("Bad Request");
        if (errors != null) {
            problem.setProperty("errors", errors);
        }
        return problem;
    }
}
