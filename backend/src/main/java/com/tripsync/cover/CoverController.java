package com.tripsync.cover;

import com.tripsync.trip.PathIds;
import com.tripsync.trip.TripResponse;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * OWNER only.
 *
 * <pre>
 * POST   /api/v1/trips/{tripId}/cover/search  body { query (2..100), page (1..5, default 1) }
 *                                             200 { items: [cover...at most 12], page, totalPages (0..5) }
 * PUT    /api/v1/trips/{tripId}/cover         body { photoId }   200 TripResponse
 * DELETE /api/v1/trips/{tripId}/cover         200 TripResponse (also when there was no cover)
 * </pre>
 *
 * A search is a POST so that what is searched for stays out of URLs and access logs. 404 "Trip not found." for a
 * missing trip and for a non-member alike, 403 for a member; the other refusals are in CoverException. Bodies are
 * read as bytes and parsed by the service after authorization; Content-Type is not checked.
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/cover")
public class CoverController {

    private final CoverService service;

    public CoverController(CoverService service) {
        this.service = service;
    }

    @PostMapping("/search")
    CoverSearchResponse search(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        return service.search(jwt, PathIds.tripId(tripId), body(request));
    }

    @PutMapping
    TripResponse select(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId, HttpServletRequest request) {
        return service.select(jwt, PathIds.tripId(tripId), body(request));
    }

    @DeleteMapping
    TripResponse remove(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        return service.remove(jwt, PathIds.tripId(tripId));
    }

    /** At most one byte over the limit is read; a body that cannot be read is a malformed one. */
    private static byte[] body(HttpServletRequest request) {
        try {
            return request.getInputStream().readNBytes(CoverRequests.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw CoverException.malformedBody();
        }
    }
}
