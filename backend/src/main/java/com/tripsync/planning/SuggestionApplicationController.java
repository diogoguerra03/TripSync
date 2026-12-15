package com.tripsync.planning;

import com.tripsync.trip.PathIds;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * <pre>
 * POST /api/v1/trips/{tripId}/itinerary-suggestion-applications   {proposalToken, suggestionIds, idempotencyKey}
 *                                                     200 {@link SuggestionApplicationResponse}
 * </pre>
 *
 * Any member, with a proposal made for them; 404 "Trip not found." for a missing trip and a non-member alike; the
 * refusals are in {@link SuggestionApplicationException}.
 */
@RestController
class SuggestionApplicationController {

    private final SuggestionApplicationService service;

    SuggestionApplicationController(SuggestionApplicationService service) {
        this.service = service;
    }

    @PostMapping("/api/v1/trips/{tripId}/itinerary-suggestion-applications")
    SuggestionApplicationResponse apply(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        byte[] body;
        try {
            body = request.getInputStream().readNBytes(SuggestionApplicationRequest.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw DayOrderException.malformedBody();
        }
        return service.apply(jwt, trip, body);
    }
}
