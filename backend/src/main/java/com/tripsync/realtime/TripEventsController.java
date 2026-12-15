package com.tripsync.realtime;

import com.tripsync.trip.PathIds;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Server-sent events of one trip, for its members. The token travels in the Authorization header only.
 *
 * <pre>
 * GET /api/v1/trips/{tripId}/events   200 text/event-stream
 * event: ready    data: {}                         subscribed; read the trip again now
 * event: change   data: {"areas":["bookings"]}     trip, members, itinerary, finance, bookings, checklists
 * event: closed   data: {"reason":"access_ended"}  trip_deleted, token_expired, lifetime, server_shutdown, resync
 * : hb                                             heartbeat
 * </pre>
 *
 * 404 "Trip not found." for a missing trip and a non-member alike; 429 realtime_limit_reached and 503
 * realtime_unavailable with Retry-After.
 */
@RestController
class TripEventsController {

    /** The container's own timeout, only a backstop behind the stream's deadline. */
    private static final long TIMEOUT_MARGIN_MILLIS = 60_000;

    private final TripParticipation participation;
    private final RealtimeHub hub;
    private final RealtimeProperties properties;

    TripEventsController(TripParticipation participation, RealtimeHub hub, RealtimeProperties properties) {
        this.participation = participation;
        this.hub = hub;
        this.properties = properties;
    }

    @GetMapping("/api/v1/trips/{tripId}/events")
    ResponseEntity<SseEmitter> events(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpMethod method, HttpServletResponse response) {
        // GET mappings serve HEAD too, and a body nobody receives would hold a place until its deadline.
        if (HttpMethod.HEAD.equals(method)) {
            return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).header(HttpHeaders.ALLOW, "GET").build();
        }
        UUID trip = PathIds.tripId(tripId);
        UUID caller = TripService.subject(jwt);
        // Stricter than the decoder, which allows clock skew: a stream never outlives exp.
        Instant expiry = jwt.getExpiresAt();
        if (expiry == null || !expiry.isAfter(Instant.now())) {
            throw new InvalidBearerTokenException("The token has expired");
        }
        participation.requireMember(caller, trip); // outsiders take no place
        RealtimeHub.Subscription subscription = hub.register(trip, caller, expiry);
        try {
            // Again, AFTER registering: a removal or deletion either committed before this read and is seen here, or
            // commits after it and finds the subscription.
            participation.requireMember(caller, trip);
            SseEmitter emitter = new SseEmitter(properties.maxLifetime().toMillis() + TIMEOUT_MARGIN_MILLIS);
            emitter.onCompletion(() -> hub.discard(subscription));
            emitter.onError(failure -> hub.discard(subscription));
            emitter.onTimeout(() -> {
                if (hub.discard(subscription)) {
                    emitter.complete();
                }
            });
            if (!commit(response)) {
                hub.discard(subscription);
                return null; // nobody is there to answer
            }
            hub.open(subscription, new SseEventSink(emitter));
            return ResponseEntity.ok()
                    .contentType(MediaType.TEXT_EVENT_STREAM)
                    .body(emitter);
        } catch (RuntimeException e) {
            hub.discard(subscription);
            throw e;
        }
    }

    /**
     * Sends status and headers now, on the request thread, before the hub may write. The security headers are added
     * when the response is first committed; left to a writer thread's first message, that can happen while this thread
     * is still adding them, and the response goes out without some of them ({@code Cache-Control} included).
     *
     * @return false if the client has already gone
     */
    private static boolean commit(HttpServletResponse response) {
        response.setStatus(HttpStatus.OK.value());
        response.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
        response.setHeader("X-Accel-Buffering", "no"); // nginx: do not buffer this response
        try {
            response.flushBuffer();
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}
