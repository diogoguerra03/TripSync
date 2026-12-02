package com.tripsync.trip;

import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * Strict path-id parsing shared by the trip, invitation and itinerary controllers. Parsed here, not by Spring's converter:
 * UUID.fromString accepts short groups ("3-3-3-3-3"), and the converter's own 400 quotes the offending
 * text. Anything but the canonical 8-4-4-4-12 form is a generic 400 that does not repeat the input.
 */
public final class PathIds {

    private static final Pattern UUID_TEXT =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    private PathIds() {
    }

    public static UUID tripId(String id) {
        return parse(id, "Invalid trip id.");
    }

    public static UUID userId(String id) {
        return parse(id, "Invalid user id.");
    }

    public static UUID invitationId(String id) {
        return parse(id, "Invalid invitation id.");
    }

    public static UUID activityId(String id) {
        return parse(id, "Invalid activity id.");
    }

    public static UUID checklistId(String id) {
        return parse(id, "Invalid checklist id.");
    }

    public static UUID checklistItemId(String id) {
        return parse(id, "Invalid item id.");
    }

    public static UUID bookingId(String id) {
        return parse(id, "Invalid booking id.");
    }

    public static UUID expenseId(String id) {
        return parse(id, "Invalid expense id.");
    }

    public static UUID settlementId(String id) {
        return parse(id, "Invalid settlement id.");
    }

    /** Whether the text is an id in the one accepted form, for ids that arrive in a body. */
    public static boolean isId(String text) {
        return UUID_TEXT.matcher(text).matches();
    }

    private static UUID parse(String id, String detail) {
        if (!UUID_TEXT.matcher(id).matches()) {
            ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, detail);
            problem.setTitle("Bad Request");
            throw new ErrorResponseException(HttpStatus.BAD_REQUEST, problem, null);
        }
        return UUID.fromString(id);
    }
}
