package com.tripsync.routing;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.ItineraryStops.Stop;
import com.tripsync.trip.TripService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * The routes of one day, calculated only when asked. The activities and their positions are read from the database,
 * never taken from the client; nothing is written. No transaction or lock is open while the provider is asked, and
 * the itinerary is read again afterwards: whoever has lost access gets the usual 404, and routes of an itinerary
 * that has changed meanwhile are refused (409) rather than returned. Legs are calculated one after the other.
 */
@Service
public class RouteService {

    private static final Logger log = LoggerFactory.getLogger(RouteService.class);
    private static final Duration LOG_PAUSE = Duration.ofMinutes(1);
    static final int MAX_ACTIVITIES = 31;
    private static final long GATE_POLL_MILLIS = 25;
    static final int MAX_CALCULATIONS_PER_USER = 2;

    /** What became of one provider question. */
    private record Outcome(RouteResponse.Status status, Route route, Long retryAfterSeconds, boolean stop) {

        static Outcome of(Optional<Route> route) {
            return route.map(r -> new Outcome(RouteResponse.Status.OK, r, null, false))
                    .orElseGet(() -> failed(RouteResponse.Status.NO_ROUTE));
        }

        static Outcome failed(RouteResponse.Status status) {
            return new Outcome(status, null, null, false);
        }

        static Outcome busy() {
            return new Outcome(RouteResponse.Status.BUSY, null, 1L, false);
        }

        /** Says something about the one who asked or about that moment, not about the route. */
        boolean ownToItsCaller() {
            return status == RouteResponse.Status.BUSY || status == RouteResponse.Status.USER_LIMIT;
        }
    }

    private final ItineraryStops itinerary;
    private final RoutingProvider provider;
    private final RoutingThrottle throttle;
    private final RouteCache cache;
    private final GeoapifyGate gate;
    private final ObjectMapper json;
    private final Duration deadline;
    private final int maxWalkMeters;
    private final int maxDriveMeters;
    private final Semaphore requests;
    private final ConcurrentHashMap<UUID, Integer> calculating = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<RouteCache.Key, CompletableFuture<Outcome>> asking = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<RoutingProviderException.Category, Instant> logged = new ConcurrentHashMap<>();
    private final Clock clock = Clock.systemUTC();

    RouteService(ItineraryStops itinerary, RoutingProvider provider, RoutingThrottle throttle, RouteCache cache,
            GeoapifyGate gate, ObjectMapper json, RoutingProperties properties) {
        this.itinerary = itinerary;
        this.provider = provider;
        this.throttle = throttle;
        this.cache = cache;
        this.gate = gate;
        this.json = json;
        this.deadline = properties.requestDeadline();
        this.maxWalkMeters = properties.maxWalkMeters();
        this.maxDriveMeters = properties.maxDriveMeters();
        this.requests = new Semaphore(properties.concurrentRequests());
    }

    RouteResponse routes(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        // Membership before anything of the request is looked at.
        itinerary.requireMember(caller, tripId);
        RouteRequest request = RouteRequest.parse(json, body);
        if (!provider.available()) {
            throw RoutingException.unavailable();
        }
        long wait = throttle.admitRequest(caller);
        if (wait > 0) {
            throw RoutingException.throttled(wait);
        }
        if (!enter(caller)) {
            throw RoutingException.busy(2);
        }
        try {
            List<Stop> before = itinerary.onDay(caller, tripId, request.date());
            if (before.size() > MAX_ACTIVITIES) {
                throw RoutingException.dayTooLong(MAX_ACTIVITIES);
            }
            List<Outcome> outcomes = calculate(caller, request, before);
            List<Stop> after = itinerary.onDay(caller, tripId, request.date());
            if (!sameRoutes(before, after)) {
                throw RoutingException.itineraryChanged();
            }
            return RouteResponse.of(request.date(), legs(request, after, outcomes));
        } finally {
            leave(caller);
        }
    }

    /** A place among the calculations running, of which one user may hold only a few. */
    private boolean enter(UUID caller) {
        if (calculating.merge(caller, 1, Integer::sum) <= MAX_CALCULATIONS_PER_USER && requests.tryAcquire()) {
            return true;
        }
        forget(caller);
        return false;
    }

    private void leave(UUID caller) {
        requests.release();
        forget(caller);
    }

    private void forget(UUID caller) {
        calculating.computeIfPresent(caller, (user, count) -> count == 1 ? null : count - 1);
    }

    /** One outcome for each consecutive pair. */
    private List<Outcome> calculate(UUID caller, RouteRequest request, List<Stop> stops) {
        long until = System.nanoTime() + deadline.toNanos();
        List<Outcome> outcomes = new ArrayList<>();
        boolean stopped = false;
        // A day can pass the same way twice: what failed is not asked again within the request.
        Map<RouteCache.Key, Outcome> failed = new HashMap<>();
        for (int i = 0; i + 1 < stops.size(); i++) {
            Stop from = stops.get(i);
            Stop to = stops.get(i + 1);
            if (from.latitude() == null || to.latitude() == null) {
                outcomes.add(Outcome.failed(RouteResponse.Status.MISSING_LOCATION));
                continue;
            }
            RoutingMode mode = request.modeOf(from.id(), to.id());
            Point start = Point.of(from.latitude(), from.longitude());
            Point end = Point.of(to.latitude(), to.longitude());
            if (start.equals(end)) {
                outcomes.add(Outcome.of(Optional.of(new Route(0, 0, List.of()))));
                continue;
            }
            double straight = start.metersTo(end);
            if (straight > (mode == RoutingMode.WALK ? maxWalkMeters : maxDriveMeters)) {
                outcomes.add(Outcome.failed(RouteResponse.Status.TOO_FAR));
                continue;
            }
            RouteCache.Key key = new RouteCache.Key(mode, start, end);
            Optional<Route> known = cache.get(key);
            if (known != null) {
                outcomes.add(Outcome.of(known));
                continue;
            }
            Outcome before = failed.get(key);
            if (before != null) {
                outcomes.add(before);
                continue;
            }
            if (stopped) {
                outcomes.add(Outcome.failed(RouteResponse.Status.PROVIDER_ERROR));
                continue;
            }
            // Roads are longer than the straight line: the estimate leans high.
            Outcome outcome = ask(caller, key, RoutingThrottle.creditsFor(straight * 1.5), until);
            stopped = outcome.stop();
            if (outcome.status() == RouteResponse.Status.PROVIDER_ERROR) {
                failed.put(key, outcome);
            }
            outcomes.add(outcome);
        }
        return outcomes;
    }

    /** At most one question at a time for the same route: whoever else wants it waits for that answer. */
    private Outcome ask(UUID caller, RouteCache.Key key, int estimate, long until) {
        while (until - System.nanoTime() > 0) {
            CompletableFuture<Outcome> mine = new CompletableFuture<>();
            CompletableFuture<Outcome> other = asking.putIfAbsent(key, mine);
            if (other == null) {
                Outcome outcome = Outcome.failed(RouteResponse.Status.PROVIDER_ERROR);
                try {
                    // The one before may have finished between the cache check and here.
                    Optional<Route> known = cache.get(key);
                    outcome = known != null ? Outcome.of(known) : fetch(caller, key, estimate, until);
                    return outcome;
                } finally {
                    asking.remove(key, mine);
                    mine.complete(outcome);
                }
            }
            try {
                Outcome shared = other.get(Math.max(0, until - System.nanoTime()), TimeUnit.NANOSECONDS);
                if (!shared.ownToItsCaller()) {
                    return shared;
                }
            } catch (TimeoutException e) {
                break;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            } catch (ExecutionException e) {
                return Outcome.failed(RouteResponse.Status.PROVIDER_ERROR); // never completed that way
            }
        }
        return Outcome.busy();
    }

    private Outcome fetch(UUID caller, RouteCache.Key key, int estimate, long until) {
        RoutingThrottle.Decision decision = throttle.charge(caller, estimate);
        if (decision.charge() == null) {
            RoutingThrottle.Refusal refusal = decision.refusal();
            return new Outcome(refusal.everyone() ? RouteResponse.Status.DAILY_LIMIT : RouteResponse.Status.USER_LIMIT,
                    null, refusal.retryAfterSeconds(), false);
        }
        GeoapifyGate.Slot slot = slot(until);
        if (slot == null) {
            throttle.refund(decision.charge()); // nothing was sent
            return Outcome.busy();
        }
        try (slot) {
            Optional<Route> route = provider.route(key.mode(), key.from(), key.to());
            route.ifPresent(r -> throttle.settle(decision.charge(),
                    RoutingThrottle.creditsFor(r.distanceMeters())));
            cache.put(key, route);
            return Outcome.of(route);
        } catch (RoutingProviderException e) {
            report(e.category());
            return new Outcome(RouteResponse.Status.PROVIDER_ERROR, null, null, e.stopsTheRequest());
        }
    }

    /** Waits for the shared gate, leaving one of its places to place search; null when the time is up. */
    private GeoapifyGate.Slot slot(long until) {
        while (until - System.nanoTime() > 0) {
            GeoapifyGate.Slot slot = gate.tryAcquire(1);
            if (slot != null) {
                return slot;
            }
            try {
                Thread.sleep(GATE_POLL_MILLIS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return null;
            }
        }
        return null;
    }

    /** Whether the routes calculated for the first are routes of the second: order, positions and times. */
    private static boolean sameRoutes(List<Stop> before, List<Stop> after) {
        if (before.size() != after.size()) {
            return false;
        }
        for (int i = 0; i < before.size(); i++) {
            Stop a = before.get(i);
            Stop b = after.get(i);
            if (!a.id().equals(b.id()) || !Objects.equals(a.latitude(), b.latitude())
                    || !Objects.equals(a.longitude(), b.longitude())
                    || !Objects.equals(a.startTime(), b.startTime()) || !Objects.equals(a.endTime(), b.endTime())) {
                return false;
            }
        }
        return true;
    }

    private static List<RouteResponse.Leg> legs(RouteRequest request, List<Stop> stops, List<Outcome> outcomes) {
        List<RouteResponse.Leg> legs = new ArrayList<>();
        for (int i = 0; i < outcomes.size(); i++) {
            Stop from = stops.get(i);
            Stop to = stops.get(i + 1);
            Outcome outcome = outcomes.get(i);
            Route route = outcome.route();
            Long distance = route == null ? null : route.distanceMeters();
            Long duration = route == null ? null : route.durationSeconds();
            RouteResponse.Geometry geometry = route == null || route.points().isEmpty() ? null
                    : new RouteResponse.Geometry("LineString", route.points());
            legs.add(new RouteResponse.Leg(from.id(), to.id(), from.version(), to.version(),
                    request.modeOf(from.id(), to.id()), outcome.status(), distance, duration, geometry,
                    ScheduleWarning.between(from, to, duration), outcome.retryAfterSeconds()));
        }
        return legs;
    }

    /** Categories only, and each at most once a minute. */
    private void report(RoutingProviderException.Category category) {
        Instant now = clock.instant();
        Instant last = logged.get(category);
        if (last != null && now.isBefore(last.plus(LOG_PAUSE))) {
            return;
        }
        logged.put(category, now);
        switch (category) {
            case KEY_REJECTED, CLIENT_SETUP -> log.error("Routing failed: category={}", category);
            default -> log.warn("Routing failed: category={}", category);
        }
    }
}
