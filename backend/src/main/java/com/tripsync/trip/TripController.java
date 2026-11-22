package com.tripsync.trip;

import jakarta.validation.Valid;
import java.net.URI;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.ErrorResponseException;

/**
 * Trips of the authenticated user; the owner is always the JWT subject, never taken from path, query or
 * body (an ownerId in the body is ignored).
 *
 * <pre>
 * POST /api/v1/trips        body { name, destinationCity, destinationCountry, startDate, endDate, description? }
 *                           201 + Location: /api/v1/trips/{id} + TripResponse
 * GET  /api/v1/trips/{id}   200 TripResponse | 404 (missing or not yours, identical) | 400 (id not a UUID)
 * PATCH /api/v1/trips/{id}  body: any subset of { name, destinationCity, destinationCountry, startDate,
 *                           endDate, description }; absent key = unchanged; description null/""/blank clears
 *                           it; null/blank for any other field = 400; unknown keys (id, ownerId, createdAt,
 *                           updatedAt...) ignored; no known key = 400 "No fields to update."; same
 *                           validation as POST on the merged trip (a date conflict is reported on the
 *                           date sent: startDate if only startDate was sent, else endDate). 200 TripResponse
 *                           (unchanged values: 200, updatedAt untouched) | 404 (checked before validation)
 *                           | 400 (bad id, body or values)
 * DELETE /api/v1/trips/{id} 204 no body | 404 (missing, not yours or already deleted) | 400 (id not a UUID)
 * GET  /api/v1/trips        200 { "items": [TripResponse...] } - only the caller's trips, ordered by
 *                           startDate then id; TEMPORARY cap of 200, no pagination yet (to be added)
 * TripResponse: { id, name, destinationCity, destinationCountry, startDate, endDate, description (nullable),
 *                 ownerId, createdAt, updatedAt }
 * </pre>
 *
 * <p>Validation (400 problem+json with {@code errors:[{field, message}]}; messages never echo input):
 * name and destinationCity 1..100 characters after trimming (Unicode spaces become plain spaces; no control
 * or invisible characters, at least one visible character); destinationCountry ISO 3166-1 alpha-2
 * (after trimming exactly two ASCII letters [A-Za-z]{2}, case-insensitive, returned upper-case; official
 * codes plus the documented exception XK for Kosovo; UK, EU, ZZ... are rejected); description optional,
 * at most 2000 characters, newlines allowed, blank means none; startDate and endDate JSON strings
 * yyyy-MM-dd with a year in 2000..2100, endDate not before startDate (equal is fine) and
 * ChronoUnit.DAYS.between(startDate, endDate) at most 365 (the cross-field errors are reported on
 * endDate). That is end minus start, so a trip spans at most 366 calendar days counting both ends:
 * 2027-01-01..2028-01-01 is valid, 2027-01-01..2028-01-02 is rejected. Strings must be JSON strings (no numbers/booleans) and dates must not be date-times.
 */
@RestController
@RequestMapping("/api/v1/trips")
public class TripController {

    private final TripService tripService;

    public TripController(TripService tripService) {
        this.tripService = tripService;
    }

    @PostMapping
    public ResponseEntity<TripResponse> create(
            @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody CreateTripRequest request) {
        Trip trip = tripService.create(jwt, request);
        return ResponseEntity.created(URI.create("/api/v1/trips/" + trip.getId())).body(TripResponse.from(trip));
    }

    @GetMapping("/{id}")
    public TripResponse get(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        return TripResponse.from(tripService.get(jwt, parseId(id)));
    }

    @PatchMapping("/{id}")
    public TripResponse update(
            @AuthenticationPrincipal Jwt jwt, @PathVariable String id, @RequestBody PatchTripRequest request) {
        return TripResponse.from(tripService.update(jwt, parseId(id), request));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        tripService.delete(jwt, parseId(id));
        return ResponseEntity.noContent().build();
    }

    @GetMapping
    public TripListResponse list(@AuthenticationPrincipal Jwt jwt) {
        return TripListResponse.from(tripService.list(jwt));
    }

    private static final Pattern UUID_TEXT =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    /**
     * Parsed here, not by Spring's converter: UUID.fromString accepts short groups ("3-3-3-3-3"), and the
     * converter's own 400 quotes the offending text. Anything but the canonical 8-4-4-4-12 form is a
     * generic 400 that does not repeat the input.
     */
    private static UUID parseId(String id) {
        if (!UUID_TEXT.matcher(id).matches()) {
            ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Invalid trip id.");
            problem.setTitle("Bad Request");
            throw new ErrorResponseException(HttpStatus.BAD_REQUEST, problem, null);
        }
        return UUID.fromString(id);
    }
}
