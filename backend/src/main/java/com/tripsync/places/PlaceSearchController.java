package com.tripsync.places;

import com.tripsync.trip.PathIds;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * <pre>
 * POST /api/v1/trips/{tripId}/places/search   200 {items: [...at most 5], attribution: [{text, url}]}
 *                                             body: query (3..100), language (optional, "en")
 * </pre>
 *
 * A POST so that what is searched for stays out of URLs and access logs. 404 "Trip not found." for a missing trip
 * and for a non-member alike; the other refusals are in {@link PlaceSearchException}. The body is read as bytes and
 * parsed by the service after authorization; Content-Type is not checked (as for activities).
 */
@RestController
public class PlaceSearchController {

    private final PlaceSearchService service;

    public PlaceSearchController(PlaceSearchService service) {
        this.service = service;
    }

    @PostMapping("/api/v1/trips/{tripId}/places/search")
    PlaceSearchResponse search(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        return service.search(jwt, PathIds.tripId(tripId), body(request));
    }

    /** At most one byte over the limit is read; a body that cannot be read is a malformed one. */
    private static byte[] body(HttpServletRequest request) {
        try {
            return request.getInputStream().readNBytes(PlaceSearchRequest.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw PlaceSearchException.malformedBody();
        }
    }
}
