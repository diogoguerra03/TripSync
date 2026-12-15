package com.tripsync.planning;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * Why a proposal was not applied, as problem+json; nothing was written. Besides these: the usual 404, the 400s of the
 * body and 409 {@code activity_limit_reached}, after which a smaller selection of the same proposal can still be applied.
 * Making room by deleting activities changes the trip, so the proposal is then out of date.
 */
class SuggestionApplicationException extends ErrorResponseException {

    private SuggestionApplicationException(HttpStatus status, String code, String detail) {
        super(status, ProblemDetail.forStatusAndDetail(status, detail), null);
        getBody().setTitle(status.getReasonPhrase());
        getBody().setProperty("code", code);
    }

    /** Also another user's or another trip's: whether that one exists is not said. */
    static SuggestionApplicationException invalidProposal() {
        return new SuggestionApplicationException(HttpStatus.BAD_REQUEST, "invalid_proposal",
                "The proposal is not valid. Generate suggestions again.");
    }

    static SuggestionApplicationException expired() {
        return new SuggestionApplicationException(HttpStatus.GONE, "proposal_expired",
                "The proposal has expired. Generate suggestions again.");
    }

    static SuggestionApplicationException alreadyApplied() {
        return new SuggestionApplicationException(HttpStatus.CONFLICT, "proposal_already_applied",
                "These suggestions were already applied.");
    }

    static SuggestionApplicationException itineraryChanged() {
        return new SuggestionApplicationException(HttpStatus.CONFLICT, "itinerary_changed",
                "The trip changed since the suggestions were made. Generate them again.");
    }

    static SuggestionApplicationException duplicatePlace() {
        return new SuggestionApplicationException(HttpStatus.CONFLICT, "duplicate_place",
                "A selected place is already in the itinerary.");
    }

    static SuggestionApplicationException idempotencyConflict() {
        return new SuggestionApplicationException(HttpStatus.CONFLICT, "idempotency_conflict",
                "This idempotency key was used for another request.");
    }
}
