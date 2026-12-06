package com.tripsync.planning;

import com.tripsync.trip.PathIds;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/**
 * <pre>
 * GET /api/v1/trips/{tripId}/insights   200 {insights: [{code, severity, date, dates, activityIds, bookingIds,
 *                                       details}], total, truncated}
 * </pre>
 *
 * Any member; 404 "Trip not found." for a missing trip and for a non-member alike; 400 for a bad id. Read-only.
 */
@RestController
class InsightController {

    private final InsightService service;

    InsightController(InsightService service) {
        this.service = service;
    }

    @GetMapping("/api/v1/trips/{tripId}/insights")
    InsightsResponse insights(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        UUID trip = PathIds.tripId(tripId);
        return service.insights(jwt, trip);
    }
}
