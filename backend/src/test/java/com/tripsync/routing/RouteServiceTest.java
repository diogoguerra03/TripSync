package com.tripsync.routing;

import static com.tripsync.routing.RoutingTestSupport.route;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.ItineraryStops.Stop;
import com.tripsync.routing.RouteResponse.Status;
import com.tripsync.routing.RoutingProviderException.Category;
import com.tripsync.trip.TripParticipation;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** Legs, cache, quotas, shared questions, stale results and failures, with the itinerary and provider faked. */
@ExtendWith(OutputCaptureExtension.class)
class RouteServiceTest {

    private static final UUID TRIP = UUID.randomUUID();

    /** Answers with {@code answer}, recording each question. */
    private static final class FakeProvider implements RoutingProvider {
        final List<String> asked = new ArrayList<>();
        volatile Supplier<Optional<Route>> answer = () -> Optional.of(RoutingTestSupport.route(100, 60));

        @Override
        public boolean available() {
            return true;
        }

        @Override
        public Optional<Route> route(RoutingMode mode, Point from, Point to) {
            synchronized (asked) {
                asked.add(mode + " " + from.latitudeE5() + ">" + to.latitudeE5());
            }
            return answer.get();
        }
    }

    private final ItineraryStops itinerary = mock(ItineraryStops.class);
    private final FakeProvider provider = new FakeProvider();
    private int readsBefore;

    private RouteService service(RoutingProperties properties, int perSecond) {
        Clock clock = Clock.systemUTC();
        return new RouteService(itinerary, provider, new RoutingThrottle(properties, clock),
                new RouteCache(properties, clock), new GeoapifyGate(clock, perSecond, 10),
                JsonMapper.builder().build(), properties);
    }

    private RouteService service() {
        return service(RoutingTestSupport.properties(), 100);
    }

    private static Stop stop(double latitude) {
        return new Stop(UUID.randomUUID(), 0, latitude, -9.0, null, null);
    }

    private static Stop nowhere() {
        return new Stop(UUID.randomUUID(), 0, null, null, null, null);
    }

    private void day(Stop... stops) {
        when(itinerary.onDay(any(), any(), any())).thenReturn(List.of(stops));
    }

    private static RouteResponse ask(RouteService service, UUID user, String extra) {
        Jwt jwt = Jwt.withTokenValue("t").header("alg", "none").subject(user.toString()).build();
        return service.routes(jwt, TRIP,
                ("{\"date\":\"2027-05-02\"" + extra + "}").getBytes(StandardCharsets.UTF_8));
    }

    private static RouteResponse ask(RouteService service) {
        return ask(service, UUID.randomUUID(), "");
    }

    private static List<Status> statuses(RouteResponse response) {
        return response.legs().stream().map(RouteResponse.Leg::status).toList();
    }

    private static String code(ErrorResponseException e) {
        return String.valueOf(e.getBody().getProperties().get("code"));
    }

    @Test
    void legsFollowTheItineraryAndAMissingLocationBreaksTheChain() {
        Stop a = stop(38.70);
        Stop b = stop(38.71);
        Stop none = nowhere();
        Stop c = stop(38.72);
        Stop d = stop(38.73);
        day(a, b, none, c, d);

        RouteResponse response = ask(service());

        assertThat(response.legs()).extracting(RouteResponse.Leg::fromActivityId)
                .containsExactly(a.id(), b.id(), none.id(), c.id());
        assertThat(statuses(response))
                .containsExactly(Status.OK, Status.MISSING_LOCATION, Status.MISSING_LOCATION, Status.OK);
        assertThat(provider.asked).containsExactly("WALK 3870000>3871000", "WALK 3872000>3873000");
        assertThat(response.legs().get(1).distanceMeters()).isNull();
        assertThat(response.legs().get(0).geometry().type()).isEqualTo("LineString");
        assertThat(response.attribution()).extracting(RouteResponse.Attribution::text)
                .contains("Powered by Geoapify");
    }

    @Test
    void anEmptyOrSingleActivityDayHasNoLegsAndAsksNothing() {
        day();
        assertThat(ask(service()).legs()).isEmpty();
        day(stop(38.7));
        assertThat(ask(service()).legs()).isEmpty();
        assertThat(provider.asked).isEmpty();
    }

    @Test
    void identicalPositionsAndImplausibleDistancesAskNothing() {
        Stop here = stop(38.700001);
        Stop same = stop(38.700002);
        day(here, same, stop(48.0));

        RouteResponse response = ask(service());

        assertThat(statuses(response)).containsExactly(Status.OK, Status.TOO_FAR);
        assertThat(response.legs().get(0).distanceMeters()).isZero();
        assertThat(response.legs().get(0).durationSeconds()).isZero();
        assertThat(response.legs().get(0).geometry()).isNull();
        assertThat(provider.asked).isEmpty();
    }

    @Test
    void theModeOfTheDayAndOfOneLegAreUsed() {
        Stop a = stop(38.70);
        Stop b = stop(38.71);
        Stop c = stop(38.72);
        day(a, b, c);

        RouteResponse response = ask(service(), UUID.randomUUID(), ",\"mode\":\"DRIVE\",\"overrides\":[{"
                + "\"fromActivityId\":\"" + b.id() + "\",\"toActivityId\":\"" + c.id() + "\",\"mode\":\"WALK\"}]");

        assertThat(response.legs()).extracting(RouteResponse.Leg::mode)
                .containsExactly(RoutingMode.DRIVE, RoutingMode.WALK);
        assertThat(provider.asked).containsExactly("DRIVE 3870000>3871000", "WALK 3871000>3872000");
    }

    @Test
    void answersAreCachedAcrossUsersByModeAndPositionsNoRouteIncluded() {
        day(stop(38.70), stop(38.71));
        RouteService service = service();
        provider.answer = Optional::empty;

        assertThat(statuses(ask(service))).containsExactly(Status.NO_ROUTE);
        assertThat(statuses(ask(service))).containsExactly(Status.NO_ROUTE);
        assertThat(provider.asked).hasSize(1);
        ask(service, UUID.randomUUID(), ",\"mode\":\"DRIVE\"");
        assertThat(provider.asked).hasSize(2);
    }

    @Test
    void aFailureIsOneLegOnlyAndIsNotCachedOrRetried() {
        day(stop(38.70), stop(38.71), stop(38.72));
        RouteService service = service();
        provider.answer = () -> {
            if (provider.asked.size() == 1) {
                throw new RoutingProviderException(Category.SERVER_ERROR);
            }
            return Optional.of(route(100, 60));
        };

        assertThat(statuses(ask(service))).containsExactly(Status.PROVIDER_ERROR, Status.OK);
        assertThat(provider.asked).hasSize(2);
        assertThat(statuses(ask(service))).containsExactly(Status.OK, Status.OK);
        assertThat(provider.asked).hasSize(3);
    }

    @Test
    void aRejectedKeyOrAProviderRateLimitStopsAskingForTheRestOfTheRequest() {
        day(stop(38.70), stop(38.71), stop(38.72), stop(38.73));
        for (Category category : new Category[] {Category.KEY_REJECTED, Category.RATE_LIMITED}) {
            provider.asked.clear();
            provider.answer = () -> {
                throw new RoutingProviderException(category);
            };

            assertThat(statuses(ask(service()))).containsOnly(Status.PROVIDER_ERROR).hasSize(3);
            assertThat(provider.asked).hasSize(1);
        }
    }

    @Test
    void theUsersCreditsRunOutLegByLegAndCachedLegsStayFree() {
        day(stop(38.70), stop(38.71), stop(38.72));
        RouteService service = service(RoutingTestSupport.limits(null, 1, null, null), 100);
        UUID user = UUID.randomUUID();

        RouteResponse response = ask(service, user, "");

        assertThat(statuses(response)).containsExactly(Status.OK, Status.USER_LIMIT);
        assertThat(response.legs().get(1).retryAfterSeconds()).isBetween(1L, 60L);
        assertThat(statuses(ask(service, user, ""))).containsExactly(Status.OK, Status.USER_LIMIT);
        assertThat(provider.asked).hasSize(1);
    }

    @Test
    void theDailyBudgetCountsDistanceSurchargesAndFailedCalls() {
        Stop a = stop(38.70);
        Stop b = stop(38.71);
        day(a, b, stop(38.72), stop(38.73));
        RouteService service = service(RoutingTestSupport.limits(null, null, null, 4), 100);
        provider.answer = () -> {
            if (provider.asked.size() == 1) {
                return Optional.of(route(1_100_000, 60)); // three credits, though one was estimated
            }
            throw new RoutingProviderException(Category.TIMEOUT); // may have been charged
        };

        assertThat(statuses(ask(service))).containsExactly(Status.OK, Status.PROVIDER_ERROR, Status.DAILY_LIMIT);
        assertThat(provider.asked).hasSize(2);
    }

    @Test
    void tooManyRequestsAndTooLongADayAreRefused() {
        day(stop(38.70), stop(38.71));
        RouteService service = service(RoutingTestSupport.limits(1, null, null, null), 100);
        UUID user = UUID.randomUUID();
        ask(service, user, "");

        ErrorResponseException throttled =
                catchThrowableOfType(ErrorResponseException.class, () -> ask(service, user, ""));
        assertThat(throttled.getStatusCode().value()).isEqualTo(429);
        assertThat(throttled.getHeaders().getFirst("Retry-After")).isNotNull();

        Stop[] many = new Stop[RouteService.MAX_ACTIVITIES + 1];
        for (int i = 0; i < many.length; i++) {
            many[i] = stop(38.70 + i * 0.001);
        }
        day(many);
        provider.asked.clear();
        ErrorResponseException tooLong = catchThrowableOfType(ErrorResponseException.class, () -> ask(service()));
        assertThat(tooLong.getStatusCode().value()).isEqualTo(422);
        assertThat(code(tooLong)).isEqualTo("route_day_too_long");
        assertThat(provider.asked).isEmpty();
    }

    @Test
    void whenTheGateHasNoRoomInTimeTheLegIsBusyAndNothingIsCharged() {
        day(stop(38.70), stop(38.71), stop(38.72), stop(38.73));
        RoutingProperties shortDeadline = new RoutingProperties("k", null, null, Duration.ofSeconds(1), null, null,
                null, null, 2, null, null, null, null, null, null, null, null);
        // Two a second, one of them left to place search: one call, then no room before the deadline of 1s.
        RoutingThrottle throttle = new RoutingThrottle(shortDeadline, Clock.systemUTC());
        RouteService service = new RouteService(itinerary, provider, throttle,
                new RouteCache(shortDeadline, Clock.systemUTC()),
                new GeoapifyGate(Clock.fixed(java.time.Instant.EPOCH, java.time.ZoneOffset.UTC), 2, 10),
                JsonMapper.builder().build(), shortDeadline);

        RouteResponse response = ask(service);

        assertThat(statuses(response)).containsExactly(Status.OK, Status.BUSY, Status.BUSY);
        assertThat(provider.asked).hasSize(1);
        assertThat(throttle.spentToday()).isEqualTo(1); // the leg that was never sent was given back
    }

    @Test
    void theSameQuestionAtTheSameTimeIsAskedOnce() throws Exception {
        day(stop(38.70), stop(38.71));
        RouteService service = service();
        CountDownLatch inside = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        provider.answer = () -> {
            inside.countDown();
            await(release);
            return Optional.of(route(100, 60));
        };
        List<Thread> threads = new CopyOnWriteArrayList<>();
        ExecutorService pool = Executors.newFixedThreadPool(4, task -> {
            Thread thread = new Thread(task);
            threads.add(thread);
            return thread;
        });
        try {
            CompletableFuture<RouteResponse> first = CompletableFuture.supplyAsync(() -> ask(service), pool);
            await(inside);
            List<CompletableFuture<RouteResponse>> others = new ArrayList<>();
            for (int i = 0; i < 3; i++) {
                others.add(CompletableFuture.supplyAsync(() -> ask(service), pool));
            }
            awaitSharing(threads, 3);
            release.countDown();

            assertThat(statuses(first.get(5, TimeUnit.SECONDS))).containsExactly(Status.OK);
            for (CompletableFuture<RouteResponse> other : others) {
                assertThat(statuses(other.get(5, TimeUnit.SECONDS))).containsExactly(Status.OK);
            }
            assertThat(provider.asked).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void whoeverWaitedForACallThatWasNeverMadeAsksItself() throws Exception {
        day(stop(38.70), stop(38.71));
        RoutingProperties properties = new RoutingProperties("k", null, null, Duration.ofSeconds(2), null, null,
                null, null, null, null, null, null, null, null, null, null, null);
        GeoapifyGate gate = new GeoapifyGate(Clock.systemUTC(), 100, 2);
        RoutingThrottle throttle = new RoutingThrottle(properties, Clock.systemUTC());
        RouteService service = new RouteService(itinerary, provider, throttle,
                new RouteCache(properties, Clock.systemUTC()), gate, JsonMapper.builder().build(), properties);
        GeoapifyGate.Slot taken = gate.tryAcquire(0); // leaves nothing under routing's headroom
        List<Thread> threads = new CopyOnWriteArrayList<>();
        ExecutorService pool = Executors.newFixedThreadPool(2, task -> {
            Thread thread = new Thread(task);
            threads.add(thread);
            return thread;
        });
        try {
            CompletableFuture<RouteResponse> first = CompletableFuture.supplyAsync(() -> ask(service), pool);
            Thread.sleep(1000); // half the first one's deadline, so the second's ends after it
            CompletableFuture<RouteResponse> second = CompletableFuture.supplyAsync(() -> ask(service), pool);
            awaitSharing(threads, 1);

            assertThat(statuses(first.get(5, TimeUnit.SECONDS))).containsExactly(Status.BUSY);
            taken.close();
            assertThat(statuses(second.get(5, TimeUnit.SECONDS))).containsExactly(Status.OK);
            assertThat(provider.asked).hasSize(1);
        } finally {
            taken.close();
            pool.shutdownNow();
        }
    }

    @Test
    void aUsersCreditLimitIsNotCachedForOthers() {
        Stop a = stop(38.70);
        Stop b = stop(38.71);
        RoutingProperties one = RoutingTestSupport.limits(null, 1, null, null);
        RouteService service = service(one, 100);
        UUID spent = UUID.randomUUID();
        day(stop(38.50), stop(38.51));
        ask(service, spent, ""); // the user's only credit
        day(a, b);

        assertThat(statuses(ask(service, spent, ""))).containsExactly(Status.USER_LIMIT);
        assertThat(statuses(ask(service))).containsExactly(Status.OK);
    }

    @Test
    void anItineraryThatChangedMeanwhileGivesAConflictNotStaleRoutes() {
        Stop a = stop(38.70);
        Stop b = stop(38.71);
        List<Stop> moved = List.of(a, new Stop(b.id(), 1, 38.75, -9.0, null, null));
        List<Stop> retimed = List.of(a, new Stop(b.id(), 1, 38.71, -9.0, LocalTime.NOON, null));
        List<Stop> sideways = List.of(a, new Stop(b.id(), 1, 38.71, -9.5, null, null));
        List<Stop> ending = List.of(a, new Stop(b.id(), 1, 38.71, -9.0, null, LocalTime.NOON));
        for (List<Stop> after : List.of(moved, sideways, retimed, ending, List.of(b, a), List.of(a))) {
            when(itinerary.onDay(any(), any(), any())).thenReturn(List.of(a, b), after);

            ErrorResponseException e = catchThrowableOfType(ErrorResponseException.class, () -> ask(service()));

            assertThat(e.getStatusCode().value()).isEqualTo(409);
            assertThat(code(e)).isEqualTo("itinerary_changed");
        }
    }

    @Test
    void aChangeThatLeavesTheRoutesAloneIsNotAConflictAndTheNewVersionIsReturned() {
        Stop a = stop(38.70);
        Stop b = stop(38.71);
        when(itinerary.onDay(any(), any(), any()))
                .thenReturn(List.of(a, b), List.of(a, new Stop(b.id(), 5, 38.71, -9.0, null, null)));

        assertThat(ask(service()).legs().get(0).toVersion()).isEqualTo(5);
    }

    @Test
    void accessLostWhileCalculatingReturnsNothing() {
        when(itinerary.onDay(any(), any(), any())).thenReturn(List.of(stop(38.70), stop(38.71)))
                .thenThrow(TripParticipation.tripNotFound());

        ErrorResponseException e = catchThrowableOfType(ErrorResponseException.class, () -> ask(service()));

        assertThat(e.getStatusCode().value()).isEqualTo(404);
    }

    @Test
    void aNonMemberGetsThe404BeforeTheBodyIsRead() {
        doThrow(TripParticipation.tripNotFound()).when(itinerary).requireMember(any(), any());

        ErrorResponseException e = catchThrowableOfType(ErrorResponseException.class,
                () -> ask(service(), UUID.randomUUID(), ",\"nonsense\":1"));

        assertThat(e.getStatusCode().value()).isEqualTo(404);
        assertThat(provider.asked).isEmpty();
    }

    /** Until that many threads are waiting for another one's answer. */
    private static void awaitSharing(List<Thread> threads, int expected) throws InterruptedException {
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (threads.stream().filter(RouteServiceTest::waitsForAnotherAnswer).count() < expected) {
            assertThat(System.nanoTime()).as("threads waiting for a shared answer").isLessThan(until);
            Thread.sleep(5);
        }
    }

    private static boolean waitsForAnotherAnswer(Thread thread) {
        boolean inFuture = false;
        for (StackTraceElement frame : thread.getStackTrace()) {
            inFuture |= frame.getClassName().equals(CompletableFuture.class.getName())
                    && frame.getMethodName().equals("get");
            if (inFuture && frame.getClassName().equals(RouteService.class.getName())) {
                return true;
            }
        }
        return false;
    }

    @Test
    void theEstimateOfALongDriveIsChargedBeforeAsking() {
        day(stop(38.0), stop(48.0)); // some 1100 km straight, estimated at four credits
        RouteService service = service(RoutingTestSupport.limits(null, null, null, 3), 100);

        assertThat(statuses(ask(service, UUID.randomUUID(), ",\"mode\":\"DRIVE\"")))
                .containsExactly(Status.DAILY_LIMIT);
        assertThat(provider.asked).isEmpty();
    }

    @Test
    void aPairPassedTwiceIsNotAskedAgainAfterFailing() {
        Stop a = stop(38.70);
        Stop b = stop(38.71);
        day(a, b, stop(38.70), stop(38.71));
        provider.answer = () -> {
            throw new RoutingProviderException(Category.TIMEOUT);
        };

        assertThat(statuses(ask(service()))).containsOnly(Status.PROVIDER_ERROR).hasSize(3);
        assertThat(provider.asked).hasSize(2); // there, and back
    }

    @Test
    void cachedLegsAreStillServedAfterTheProviderRefusesAndNothingSensitiveIsLogged(CapturedOutput output) {
        Stop c = stop(38.72);
        Stop d = stop(38.73);
        RouteService service = service();
        day(c, d);
        ask(service);
        day(stop(38.70), stop(38.71), c, d);
        provider.answer = () -> {
            throw new RoutingProviderException(Category.KEY_REJECTED);
        };

        assertThat(statuses(ask(service)))
                .containsExactly(Status.PROVIDER_ERROR, Status.PROVIDER_ERROR, Status.OK);
        assertThat(output.getAll()).contains("category=KEY_REJECTED").doesNotContain("38.7")
                .doesNotContain(RoutingTestSupport.FAKE_KEY).doesNotContain("geoapify.com");
        assertThat(c.toString() + Point.of(38.7, -9) + RoutingTestSupport.route(1, 1)
                + new RouteCache.Key(RoutingMode.WALK, Point.of(38.7, -9), Point.of(38.8, -9)))
                .doesNotContain("38").doesNotContain("-9");
    }

    @Test
    void capacityIsGivenBackAndOneUserCannotTakeItAll() throws Exception {
        day(stop(38.70), stop(38.71));
        RoutingProperties properties = new RoutingProperties("k", null, null, null, null, null, null, null, null,
                null, null, 3, null, null, null, null, null);
        GeoapifyGate gate = new GeoapifyGate(Clock.systemUTC(), 100, 10);
        RouteService service = new RouteService(itinerary, provider, new RoutingThrottle(properties,
                Clock.systemUTC()), new RouteCache(properties, Clock.systemUTC()), gate,
                JsonMapper.builder().build(), properties);
        provider.answer = () -> {
            throw new RoutingProviderException(Category.SERVER_ERROR);
        };
        for (int i = 0; i < 5; i++) {
            assertThat(statuses(ask(service))).containsExactly(Status.PROVIDER_ERROR);
        }
        assertThat(gate.inFlight()).isZero();
        readsBefore = 10; // five requests, each reading twice

        CountDownLatch release = new CountDownLatch(1);
        provider.answer = () -> {
            await(release);
            return Optional.of(RoutingTestSupport.route(1, 1));
        };
        UUID greedy = UUID.randomUUID();
        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            List<CompletableFuture<RouteResponse>> running = new ArrayList<>();
            for (int i = 0; i < RouteService.MAX_CALCULATIONS_PER_USER; i++) {
                running.add(CompletableFuture.supplyAsync(() -> ask(service, greedy, ""), pool));
            }
            awaitAdmitted(2);
            assertThat(code(catchThrowableOfType(ErrorResponseException.class, () -> ask(service, greedy, ""))))
                    .isEqualTo("routing_busy");
            running.add(CompletableFuture.supplyAsync(() -> ask(service), pool)); // the third of three places
            awaitAdmitted(3);
            assertThat(code(catchThrowableOfType(ErrorResponseException.class, () -> ask(service))))
                    .isEqualTo("routing_busy");
            release.countDown();
            for (CompletableFuture<RouteResponse> one : running) {
                one.get(5, TimeUnit.SECONDS);
            }
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        assertThat(statuses(ask(service, greedy, ""))).containsExactly(Status.OK);
        assertThat(gate.inFlight()).isZero();
    }

    /** Until that many calculations have read the itinerary, which they do once admitted. */
    private void awaitAdmitted(int calculations) {
        verify(itinerary, timeout(5000).atLeast(readsBefore + calculations)).onDay(any(), any(), any());
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(5, TimeUnit.SECONDS)) {
                throw new AssertionError("timed out");
            }
        } catch (InterruptedException e) {
            throw new AssertionError(e);
        }
    }
}
