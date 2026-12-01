package com.tripsync.checklist;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * The refusals of the checklist routes, as problem+json with fixed texts that never repeat the input. Raised after
 * the caller's membership was established (except for a body that cannot be read). The 404 of a trip and the 403
 * are the trip feature's own.
 */
final class ChecklistProblems {

    private ChecklistProblems() {
    }

    static ErrorResponseException invalid(List<Map<String, String>> errors) {
        ErrorResponseException problem = problem(HttpStatus.BAD_REQUEST, "Bad Request", null, "Validation failed.");
        problem.getBody().setProperty("errors", errors.stream()
                .sorted(Comparator.comparing((Map<String, String> e) -> e.get("field"))
                        .thenComparing(e -> e.get("message")))
                .toList());
        return problem;
    }

    static ErrorResponseException malformedBody() {
        return problem(HttpStatus.BAD_REQUEST, "Bad Request", null, "Malformed request body.");
    }

    static ErrorResponseException noFields() {
        return problem(HttpStatus.BAD_REQUEST, "Bad Request", null, "No fields to update.");
    }

    /** No such checklist in this trip: unknown and another trip's alike. */
    static ErrorResponseException checklistNotFound() {
        return problem(HttpStatus.NOT_FOUND, "Not Found", "checklist_not_found", "Checklist not found.");
    }

    static ErrorResponseException itemNotFound() {
        return problem(HttpStatus.NOT_FOUND, "Not Found", "checklist_item_not_found", "Item not found.");
    }

    static ErrorResponseException checklistChanged() {
        return conflict("checklist_changed", "This checklist was changed in the meantime.");
    }

    static ErrorResponseException itemChanged() {
        return conflict("checklist_item_changed", "This item was changed in the meantime.");
    }

    static ErrorResponseException checklistsChanged() {
        return conflict("checklists_changed", "The trip's checklists changed in the meantime.");
    }

    static ErrorResponseException itemsChanged() {
        return conflict("checklist_items_changed", "The items of this checklist changed in the meantime.");
    }

    static ErrorResponseException assigneeNotMember() {
        return conflict("assignee_not_member", "Items can only be assigned to current members of the trip.");
    }

    static ErrorResponseException checklistLimit() {
        return conflict("checklist_limit_reached", "This trip has reached its limit of checklists.");
    }

    static ErrorResponseException itemLimit() {
        return conflict("checklist_item_limit_reached", "The limit of checklist items has been reached.");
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
