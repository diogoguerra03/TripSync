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
 * POST /api/v1/trips/{tripId}/itinerary-suggestions   {dates, pace, interests, language?}
 *                                                     200 {@link ItinerarySuggestionResponse}
 * </pre>
 *
 * Any member; 404 "Trip not found." for a missing trip and for a non-member alike; 400 for a bad id, body or date
 * (parsed only after authorization; at most 1 KiB); the other refusals are in {@link ItinerarySuggestionException}. A
 * POST because it takes a body and spends provider credits: it changes nothing of the trip.
 */
@RestController
class ItinerarySuggestionController {

    private final ItinerarySuggestionService service;

    ItinerarySuggestionController(ItinerarySuggestionService service) {
        this.service = service;
    }

    @PostMapping("/api/v1/trips/{tripId}/itinerary-suggestions")
    ItinerarySuggestionResponse suggest(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        byte[] body;
        try {
            body = request.getInputStream().readNBytes(ItinerarySuggestionRequest.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw DayOrderException.malformedBody();
        }
        return service.suggest(jwt, trip, body);
    }
}
