package com.tripsync.routing;

import com.tripsync.trip.PathIds;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class RouteController {

    private final RouteService service;

    public RouteController(RouteService service) {
        this.service = service;
    }

    @PostMapping("/api/v1/trips/{tripId}/routes")
    RouteResponse routes(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId, HttpServletRequest request) {
        return service.routes(jwt, PathIds.tripId(tripId), body(request));
    }

    private static byte[] body(HttpServletRequest request) {
        try {
            return request.getInputStream().readNBytes(RouteRequest.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw RoutingException.malformedBody();
        }
    }
}
