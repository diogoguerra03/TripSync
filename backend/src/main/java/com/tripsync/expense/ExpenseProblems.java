package com.tripsync.expense;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * The refusals of the expense, settlement and finance routes, as problem+json with fixed texts that never repeat the input.
 * Raised after the caller's membership was established (except for a body that cannot be read at all). The 404
 * of a trip and the 403 are the trip feature's own.
 */
final class ExpenseProblems {

    private ExpenseProblems() {
    }

    /** 400 with {@code errors:[{field,message}]}. */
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

    /** No such live expense in this trip: unknown, deleted, or of another trip. */
    static ErrorResponseException notFound() {
        return problem(HttpStatus.NOT_FOUND, "Not Found", "expense_not_found", "Expense not found.");
    }

    static ErrorResponseException changed() {
        return conflict("expense_changed", "This expense was changed in the meantime.");
    }

    static ErrorResponseException currencyChanged() {
        return conflict("currency_changed", "The trip's currency is not the one this request was made in.");
    }

    static ErrorResponseException currencyLocked() {
        return conflict("currency_locked",
                "The currency cannot change once the trip has an expense or a recorded payment.");
    }

    static ErrorResponseException notEligible() {
        return conflict("participant_not_eligible",
                "Someone named here cannot be part of this expense. Reload the trip's people.");
    }

    static ErrorResponseException keyMismatch() {
        return conflict("duplicate_key_mismatch", "This client key was already used for a different expense.");
    }

    static ErrorResponseException expenseLimit() {
        return conflict("expense_limit_reached", "This trip has reached its expense limit.");
    }

    /** No such live settlement in this trip: unknown, deleted, or of another trip. */
    static ErrorResponseException settlementNotFound() {
        return problem(HttpStatus.NOT_FOUND, "Not Found", "settlement_not_found", "Payment record not found.");
    }

    static ErrorResponseException paymentNotEligible() {
        return conflict("participant_not_eligible",
                "Someone named here cannot be part of this payment. Reload the trip's people.");
    }

    static ErrorResponseException paymentKeyMismatch() {
        return conflict("duplicate_key_mismatch", "This client key was already used for a different payment.");
    }

    static ErrorResponseException settlementLimit() {
        return conflict("settlement_limit_reached", "This trip has reached its limit of recorded payments.");
    }

    /** The key was cancelled: nothing was or ever will be created with it. */
    static ErrorResponseException creationCancelled() {
        return conflict("creation_cancelled", "This submission was cancelled and cannot be recorded.");
    }

    static ErrorResponseException cancellationLimit() {
        return conflict("cancellation_limit_reached", "This trip has reached your limit of cancelled submissions.");
    }

    static ErrorResponseException settingsChanged() {
        return conflict("settings_changed", "The currency or budget was changed in the meantime.");
    }

    /** @param ids the live payments like this one that were not confirmed */
    static ErrorResponseException similarSettlement(List<UUID> ids) {
        ErrorResponseException problem = conflict("similar_settlement",
                "A similar payment is already recorded. Confirm it if the money was paid again.");
        problem.getBody().setProperty("similarIds", ids);
        return problem;
    }

    /** @param unprepared current members that would have needed a new identity */
    static ErrorResponseException participantLimit(long unprepared) {
        ErrorResponseException problem = conflict("participant_limit_reached", "This trip has reached its limit of "
                + ExpenseLimits.MAX_PARTICIPANTS + " people in its financial history, so not every current member "
                + "could be prepared. Nothing was changed; people already prepared can still be used.");
        problem.getBody().setProperty("limit", ExpenseLimits.MAX_PARTICIPANTS);
        problem.getBody().setProperty("unprepared", unprepared);
        return problem;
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
