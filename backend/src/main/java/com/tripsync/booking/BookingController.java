package com.tripsync.booking;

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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The bookings of a trip (see {@link BookingService} for who may do what and {@link BookingRules} for the rules).
 *
 * <pre>
 * Under /api/v1/trips/{tripId}/bookings
 * GET    (root)        200 {items: [booking]}  ?category= ?status= (exact values; unknown: 422)
 * POST   (root)        201 booking. {category, title, status?, provider?, confirmationRef?, startDate?, startTime?,
 *                      startTimeZone?, endDate?, endTime?, endTimeZone?, origin?, destination?, locationName?,
 *                      address?, url?, notes?, activityId?, expenseId?}
 * PATCH  /{bookingId}  200 booking. {version, ...any of the fields above}; absent: unchanged, null: cleared
 * DELETE /{bookingId}  204 (owner or creator)
 * </pre>
 *
 * Every route: 404 "Trip not found." for a missing trip and for a non-member alike; 400 for a bad id or a body that is
 * not a JSON object (or over 32 KiB); 422 for invalid values.
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/bookings")
public class BookingController {

    private final BookingService service;

    public BookingController(BookingService service) {
        this.service = service;
    }

    @GetMapping
    BookingResponses.Items list(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @RequestParam(required = false) String category, @RequestParam(required = false) String status) {
        return new BookingResponses.Items(service.list(jwt, PathIds.tripId(tripId), category, status));
    }

    @PostMapping
    ResponseEntity<BookingResponses.Booking> create(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        BookingResponses.Booking created = service.create(jwt, trip, body(request));
        return ResponseEntity.created(URI.create("/api/v1/trips/" + trip + "/bookings/" + created.id()))
                .body(created);
    }

    @PatchMapping("/{bookingId}")
    BookingResponses.Booking update(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String bookingId, HttpServletRequest request) {
        return service.update(jwt, PathIds.tripId(tripId), PathIds.bookingId(bookingId), body(request));
    }

    @DeleteMapping("/{bookingId}")
    ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String bookingId) {
        service.delete(jwt, PathIds.tripId(tripId), PathIds.bookingId(bookingId));
        return ResponseEntity.noContent().build();
    }

    /** At most one byte over the limit is read; a body that cannot be read is a malformed one. */
    private static byte[] body(HttpServletRequest request) {
        try {
            return request.getInputStream().readNBytes(BookingRequests.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw BookingProblems.malformedBody();
        }
    }
}
