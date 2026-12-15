package com.tripsync.planning;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * Why no suggestions could be made, as problem+json. Texts are fixed: they repeat nothing of the trip or the provider.
 *
 * <pre>
 * 422 destination_not_found, destination_ambiguous, not_enough_places
 * 429 suggestions_user_limit + Retry-After         this user's share of the day
 * 503 suggestions_busy + Retry-After               one at a time per user, a few at once for everyone
 * 503 suggestions_quota_exhausted + Retry-After    the application's share of the day
 * 503 suggestions_unavailable                      switched off or not configured
 * 503 suggestions_provider_error, suggestions_timeout
 * </pre>
 */
class ItinerarySuggestionException extends ErrorResponseException {

    private ItinerarySuggestionException(HttpStatus status, String code, String detail, long retryAfterSeconds) {
        super(status, ProblemDetail.forStatusAndDetail(status, detail), null);
        getBody().setTitle(status.getReasonPhrase());
        getBody().setProperty("code", code);
        if (retryAfterSeconds > 0) {
            getHeaders().set("Retry-After", Long.toString(retryAfterSeconds));
        }
    }

    static ErrorResponseException of(CandidateException failure) {
        long wait = failure.retryAfterSeconds();
        return switch (failure.code()) {
            // The request was checked before: this would be a limit the application's settings make smaller.
            case INVALID_REQUEST -> DayOrderException.invalid("body", "asks for more than is possible");
            case UNAVAILABLE -> unavailable("suggestions_unavailable", "Suggestions are unavailable.", 0);
            case BUSY -> unavailable("suggestions_busy", "Suggestions are busy. Try again shortly.", Math.max(1, wait));
            case USER_LIMIT -> new ItinerarySuggestionException(HttpStatus.TOO_MANY_REQUESTS, "suggestions_user_limit",
                    "You have used your suggestions for now. Try again later.", Math.max(1, wait));
            case DAILY_LIMIT -> unavailable("suggestions_quota_exhausted",
                    "Suggestions have reached their daily limit.", Math.max(1, wait));
            case DESTINATION_NOT_FOUND -> unprocessable("destination_not_found",
                    "The trip's destination could not be found.");
            case DESTINATION_AMBIGUOUS -> unprocessable("destination_ambiguous",
                    "The trip's destination matches several places.");
            case NOT_ENOUGH_PLACES -> unprocessable("not_enough_places", "There are not enough places to suggest.");
            case PROVIDER_ERROR -> unavailable("suggestions_provider_error",
                    "The place provider gave no usable answer. Try again later.", 0);
            case DEADLINE -> unavailable("suggestions_timeout", "Suggestions took too long. Try again later.", 0);
        };
    }

    private static ItinerarySuggestionException unavailable(String code, String detail, long wait) {
        return new ItinerarySuggestionException(HttpStatus.SERVICE_UNAVAILABLE, code, detail, wait);
    }

    private static ItinerarySuggestionException unprocessable(String code, String detail) {
        return new ItinerarySuggestionException(HttpStatus.UNPROCESSABLE_CONTENT, code, detail, 0);
    }
}
