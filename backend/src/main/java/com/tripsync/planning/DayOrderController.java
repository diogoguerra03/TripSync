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
 * POST /api/v1/trips/{tripId}/day-order-suggestions   {date, startActivityId?}   200 {@link DayOrderSuggestion}
 *                                                     | 429 day_order_throttled + Retry-After
 * POST /api/v1/trips/{tripId}/day-order-applications  {date, activityIds, snapshot}   200 {@link DayOrderApplication}
 *                                                     | 409 itinerary_changed
 * </pre>
 *
 * Any member; 404 "Trip not found." for a missing trip and for a non-member alike; 400 for a bad id or body (parsed
 * only after authorization; at most 1 KiB and 64 KiB). A suggestion is a POST because it takes a body: it changes
 * nothing.
 */
@RestController
class DayOrderController {

    private final DayOrderService service;

    DayOrderController(DayOrderService service) {
        this.service = service;
    }

    @PostMapping("/api/v1/trips/{tripId}/day-order-suggestions")
    DayOrderSuggestion suggest(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        return service.suggest(jwt, trip, body(request, DayOrderRequest.MAX_BODY_BYTES));
    }

    @PostMapping("/api/v1/trips/{tripId}/day-order-applications")
    DayOrderApplication apply(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        return service.apply(jwt, trip, body(request, DayOrderApplyRequest.MAX_BODY_BYTES));
    }

    private static byte[] body(HttpServletRequest request, int max) {
        try {
            return request.getInputStream().readNBytes(max + 1);
        } catch (IOException e) {
            throw DayOrderException.malformedBody();
        }
    }
}
