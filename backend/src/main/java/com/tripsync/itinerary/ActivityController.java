package com.tripsync.itinerary;

import com.tripsync.trip.PathIds;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The itinerary of a trip. Who the caller is comes only from the JWT subject; every member may use every route
 * (see {@link ActivityService}). Responses are {@link ActivityResponse}.
 *
 * <pre>
 * GET    /api/v1/trips/{tripId}/activities               200 { "items": [...] }: all of them (at most 500, no
 *                                                        pagination), days by date, unscheduled last
 * POST   /api/v1/trips/{tripId}/activities               201 + Location. body: title (required), description,
 *                                                        category, date, startTime, endTime, locationName,
 *                                                        address, status | 409 activity_limit_reached
 * PATCH  /api/v1/trips/{tripId}/activities/{activityId}  200. body: "version" (required) and at least one of the
 *                                                        properties above; absent = unchanged, null = clear
 *                                                        | 404 activity_not_found | 409 activity_changed
 * DELETE /api/v1/trips/{tripId}/activities/{activityId}  204 | 404 activity_not_found
 * PUT    /api/v1/trips/{tripId}/activities/order         204. body: "date" (yyyy-MM-dd, or null for the unscheduled
 *                                                        ones; required) and "activityIds": all the activities
 *                                                        without a time of that group, in order
 *                                                        | 409 itinerary_changed
 * </pre>
 *
 * Every route: 404 "Trip not found." for a missing trip and for a non-member alike; 400 for a bad id (not echoed),
 * a malformed or oversized body, or invalid values ({@code errors:[{field,message}]}). There is deliberately no
 * 403. Bodies are read as bytes and parsed by the service after authorization; Content-Type is not checked (as for
 * invitations).
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/activities")
public class ActivityController {

    private final ActivityService service;

    public ActivityController(ActivityService service) {
        this.service = service;
    }

    @GetMapping
    ActivityListResponse list(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        return ActivityListResponse.from(service.list(jwt, PathIds.tripId(tripId)));
    }

    @PostMapping
    ResponseEntity<ActivityResponse> create(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        ActivityResponse created = ActivityResponse.from(service.create(jwt, trip, body(request)));
        return ResponseEntity.created(URI.create("/api/v1/trips/" + trip + "/activities/" + created.id()))
                .body(created);
    }

    @PatchMapping("/{activityId}")
    ActivityResponse update(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String activityId, HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        UUID activity = PathIds.activityId(activityId);
        return ActivityResponse.from(service.update(jwt, trip, activity, body(request)));
    }

    @DeleteMapping("/{activityId}")
    ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String activityId) {
        service.delete(jwt, PathIds.tripId(tripId), PathIds.activityId(activityId));
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/order")
    ResponseEntity<Void> reorder(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        service.reorder(jwt, PathIds.tripId(tripId), body(request));
        return ResponseEntity.noContent().build();
    }

    /**
     * At most one byte over the limit is read, which is enough to tell that the body is too large. A body that
     * cannot be read (the client broke off) is a malformed one, not a server error.
     */
    private static byte[] body(HttpServletRequest request) {
        try {
            return request.getInputStream().readNBytes(ActivityRequest.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw ActivityValidationException.malformedBody();
        }
    }
}
