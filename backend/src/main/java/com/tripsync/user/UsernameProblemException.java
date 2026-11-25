package com.tripsync.user;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * problem+json answers of the username claim/change operation. Messages are fixed texts: they never contain the
 * submitted username, another user's data, or whether a name is taken or reserved.
 *
 * <ul>
 *   <li>400 validation: {@code errors:[{field:"username", message}]} (same shape as the other validation errors);</li>
 *   <li>409 {@code username_unavailable}: the name is held by someone else OR reserved (deliberately identical);</li>
 *   <li>409 {@code username_change_cooldown} + {@code nextChangeAt} (ISO-8601 instant); no Retry-After, no 429;</li>
 *   <li>409 {@code username_state_changed}: concurrent changes of the same account kept the update from applying.</li>
 * </ul>
 */
final class UsernameProblemException extends ErrorResponseException {

    private UsernameProblemException(HttpStatus status, String title, String detail) {
        super(status, ProblemDetail.forStatusAndDetail(status, detail), null);
        getBody().setTitle(title);
    }

    static UsernameProblemException invalid(Usernames.Violation violation) {
        UsernameProblemException e = new UsernameProblemException(HttpStatus.BAD_REQUEST, "Bad Request", "Validation failed.");
        e.getBody().setProperty("errors", List.of(Map.of("field", "username", "message", message(violation))));
        return e;
    }

    static UsernameProblemException unavailable() {
        return conflict("username_unavailable", "That username is not available.");
    }

    static UsernameProblemException cooldown(Instant nextChangeAt) {
        UsernameProblemException e = conflict("username_change_cooldown",
                "The username was changed recently and cannot be changed again yet.");
        e.getBody().setProperty("nextChangeAt", nextChangeAt.toString());
        return e;
    }

    static UsernameProblemException stateChanged() {
        return conflict("username_state_changed", "The username changed while the request was processed. Please retry.");
    }

    private static UsernameProblemException conflict(String code, String detail) {
        UsernameProblemException e = new UsernameProblemException(HttpStatus.CONFLICT, "Conflict", detail);
        e.getBody().setProperty("code", code);
        return e;
    }

    /** Fixed text per rule; never the input. */
    static String message(Usernames.Violation violation) {
        return switch (violation) {
            case MISSING -> "is required";
            case ILLEGAL_CHARACTERS -> "may only contain the letters a-z, digits, '.' and '_'";
            case TOO_SHORT, TOO_LONG -> "must be " + Usernames.MIN_LENGTH + " to " + Usernames.MAX_LENGTH + " characters long";
            case LEADING_OR_TRAILING_SEPARATOR -> "must not start or end with '.' or '_'";
            case CONSECUTIVE_SEPARATORS -> "must not contain two '.' or '_' in a row";
            case NO_LETTER -> "must contain at least one letter";
        };
    }
}
