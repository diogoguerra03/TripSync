package com.tripsync.trip;

import jakarta.validation.Valid;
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
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Trips the authenticated user is a member of (as owner or as invited member). The caller is always the JWT
 * subject, never taken from path, query or body (an ownerId in the body is ignored); every access decision
 * is made by the service from trip membership. A user who is not a member of a trip gets the same 404 as for
 * a trip that does not exist; a member without the needed role gets 403.
 *
 * <pre>
 * POST /api/v1/trips        body { name, destinationCity, destinationCountry, startDate, endDate, description? }
 *                           201 + Location: /api/v1/trips/{id} + TripResponse (role OWNER, memberCount 1)
 * GET  /api/v1/trips/{id}   200 TripResponse | 404 (missing or not a member, identical) | 400 (id not a UUID)
 * PATCH /api/v1/trips/{id}  OWNER only. body: any subset of { name, destinationCity, destinationCountry,
 *                           startDate, endDate, description }; absent key = unchanged; description
 *                           null/""/blank clears it; null/blank for any other field = 400; unknown keys (id,
 *                           ownerId, createdAt, updatedAt...) ignored; no known key = 400 "No fields to
 *                           update."; same validation as POST on the merged trip (a date conflict is
 *                           reported on the date sent: startDate if only startDate was sent, else endDate).
 *                           200 TripResponse (unchanged values: 200, updatedAt untouched) | 403 (a MEMBER)
 *                           | 404 (missing or not a member) | 400 (bad id, body or values; 403/404 are
 *                           decided before the body is examined)
 * DELETE /api/v1/trips/{id} OWNER only. 204 no body | 403 (a MEMBER) | 404 (missing, already deleted or not
 *                           a member) | 400 (id not a UUID)
 * GET  /api/v1/trips        200 { "items": [TripResponse...] } - the trips the caller is a member of (owned
 *                           and joined), ordered by startDate then id; TEMPORARY cap of 200, no pagination
 *                           yet (to be added)
 * TripResponse: { id, name, destinationCity, destinationCountry, startDate, endDate, description (nullable),
 *                 ownerId, createdAt, updatedAt, role ("OWNER"|"MEMBER": the caller's), memberCount (owner
 *                 included), cover (nullable: { provider ("UNSPLASH"), photoId, imageUrl, altText (nullable),
 *                 photographerName, photographerUrl, photoUrl, providerUrl }, see TripCoverResponse) }
 * </pre>
 *
 * <p>Members: see {@link TripMemberController}. Cover photographs (search, choose, remove): the cover package.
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
        TripView created = tripService.create(jwt, request);
        return ResponseEntity.created(URI.create("/api/v1/trips/" + created.trip().getId()))
                .body(TripResponse.from(created));
    }

    @GetMapping("/{id}")
    public TripResponse get(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        return TripResponse.from(tripService.get(jwt, PathIds.tripId(id)));
    }

    @PatchMapping("/{id}")
    public TripResponse update(
            @AuthenticationPrincipal Jwt jwt, @PathVariable String id, @RequestBody PatchTripRequest request) {
        return TripResponse.from(tripService.update(jwt, PathIds.tripId(id), request));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        tripService.delete(jwt, PathIds.tripId(id));
        return ResponseEntity.noContent().build();
    }

    @GetMapping
    public TripListResponse list(@AuthenticationPrincipal Jwt jwt) {
        return TripListResponse.from(tripService.list(jwt));
    }
}
