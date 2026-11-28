package com.tripsync.cover;

import static com.tripsync.cover.CoverTestSupport.limits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;

class CoverThrottleTest {

    private final CoverTestSupport.MutableClock clock = new CoverTestSupport.MutableClock();
    private final UUID me = UUID.randomUUID();

    private CoverThrottle throttle(UnsplashProperties properties) {
        return new CoverThrottle(properties, clock);
    }

    private static void search(CoverThrottle throttle, UUID user) {
        try (CoverThrottle.Reservation r = throttle.reserveSearch(user)) {
            r.attempt();
        }
    }

    private static void choose(CoverThrottle throttle, UUID user) {
        try (CoverThrottle.Reservation r = throttle.reserveChoice(user)) {
            r.attempt();
            r.attempt();
        }
    }

    private static CoverException refused(Runnable call) {
        return catchThrowableOfType(CoverException.class, call::run);
    }

    private static String code(CoverException e) {
        return (String) e.getBody().getProperties().get("code");
    }

    private static long retryAfter(CoverException e) {
        return Long.parseLong(e.getHeaders().getFirst("Retry-After"));
    }

    @Test
    void searchesStopAtTheCeilingAndChoicesAtTheTotal() {
        CoverThrottle throttle = throttle(CoverTestSupport.properties());
        for (int i = 0; i < 41; i++) {
            search(throttle, UUID.randomUUID());
        }

        CoverException e = refused(() -> search(throttle, me));
        assertThat(code(e)).isEqualTo("cover_search_quota_exhausted");
        assertThat(e.getStatusCode().value()).isEqualTo(503);
        assertThat(retryAfter(e)).isEqualTo(3600);

        choose(throttle, UUID.randomUUID()); // 43
        choose(throttle, UUID.randomUUID()); // 45
        assertThat(code(refused(() -> choose(throttle, me)))).isEqualTo("cover_search_quota_exhausted");
        assertThat(throttle.counted()).isEqualTo(45);
    }

    @Test
    void aChoiceNeedsRoomForBothOfItsRequests() {
        CoverThrottle throttle = throttle(CoverTestSupport.properties());
        for (int i = 0; i < 40; i++) {
            search(throttle, UUID.randomUUID());
        }
        choose(throttle, UUID.randomUUID()); // 42
        choose(throttle, UUID.randomUUID()); // 44

        assertThat(code(refused(() -> choose(throttle, me)))).isEqualTo("cover_search_quota_exhausted");
        assertThat(throttle.counted()).isEqualTo(44);
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void oneUserHasEightAMinuteAndTwentyAnHourAndTheRefusalCostsNothing() {
        CoverThrottle throttle = throttle(CoverTestSupport.properties());
        for (int i = 0; i < 8; i++) {
            search(throttle, me);
        }
        CoverException minute = refused(() -> search(throttle, me));
        assertThat(code(minute)).isEqualTo("cover_search_throttled");
        assertThat(minute.getStatusCode().value()).isEqualTo(429);
        assertThat(retryAfter(minute)).isEqualTo(60);
        assertThat(throttle.counted()).isEqualTo(8);
        search(throttle, UUID.randomUUID()); // nobody else is held

        clock.advance(Duration.ofSeconds(60));
        for (int i = 0; i < 8; i++) {
            search(throttle, me);
        }
        clock.advance(Duration.ofSeconds(60));
        for (int i = 0; i < 4; i++) {
            search(throttle, me);
        }
        CoverException hour = refused(() -> search(throttle, me));
        assertThat(code(hour)).isEqualTo("cover_search_throttled");
        assertThat(retryAfter(hour)).isEqualTo(3600 - 120);

        clock.advance(Duration.ofSeconds(3480));
        search(throttle, me);
    }

    @Test
    void theHourRollsAndDoesNotResetOnTheHour() {
        CoverThrottle throttle = throttle(limits(2, 2, 10, 10, 2));
        search(throttle, me);
        clock.advance(Duration.ofMinutes(30));
        search(throttle, me);

        clock.advance(Duration.ofMinutes(29));
        assertThat(retryAfter(refused(() -> search(throttle, me)))).isEqualTo(60);
        clock.advance(Duration.ofMinutes(1));
        search(throttle, me);
        assertThat(code(refused(() -> search(throttle, me)))).isEqualTo("cover_search_quota_exhausted");
    }

    @Test
    void requestsNeverMadeAreGivenBackAndAttemptedOnesStayHoweverTheyEnd() {
        CoverThrottle throttle = throttle(CoverTestSupport.properties());
        try (CoverThrottle.Reservation r = throttle.reserveChoice(me)) {
            assertThat(throttle.counted()).isEqualTo(2);
            r.attempt();
            // The operation ends before the second request.
        }
        assertThat(throttle.counted()).isEqualTo(1);

        throttle.reserveChoice(me).close();
        assertThat(throttle.counted()).isEqualTo(1);

        assertThatThrownBy(() -> {
            try (CoverThrottle.Reservation r = throttle.reserveSearch(me)) {
                r.attempt();
                throw new IllegalStateException("the provider failed");
            }
        }).hasMessage("the provider failed");
        assertThat(throttle.counted()).isEqualTo(2);
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void closingTwiceGivesBackOnceAndNothingMoreCanBeAttempted() {
        CoverThrottle throttle = throttle(CoverTestSupport.properties());
        CoverThrottle.Reservation first = throttle.reserveSearch(me);
        CoverThrottle.Reservation second = throttle.reserveSearch(me);
        first.close();
        first.close();

        assertThat(throttle.inFlight()).isEqualTo(1);
        assertThatThrownBy(first::attempt).isInstanceOf(IllegalStateException.class);
        second.attempt();
        assertThatThrownBy(second::attempt).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void onlyTwoOperationsTalkToTheProviderAtOnce() {
        CoverThrottle throttle = throttle(CoverTestSupport.properties());
        CoverThrottle.Reservation one = throttle.reserveSearch(me);
        CoverThrottle.Reservation two = throttle.reserveChoice(me);

        CoverException e = refused(() -> throttle.reserveSearch(UUID.randomUUID()));
        assertThat(code(e)).isEqualTo("cover_busy");
        assertThat(retryAfter(e)).isEqualTo(1);
        assertThat(throttle.counted()).isEqualTo(3);
        one.close();
        throttle.reserveSearch(UUID.randomUUID()).close();
        two.close();
    }

    @Test
    void whatTheProviderSaysRemainsIsRespectedForAnHourOrUntilItSaysOtherwise() {
        CoverThrottle throttle = throttle(CoverTestSupport.properties());
        throttle.providerRemaining(2);

        // Room for a choice, not for a search that would eat into one.
        CoverException e = refused(() -> search(throttle, me));
        assertThat(code(e)).isEqualTo("cover_search_quota_exhausted");
        assertThat(retryAfter(e)).isEqualTo(3600);
        choose(throttle, me);
        throttle.providerRemaining(1);
        assertThat(code(refused(() -> choose(throttle, me)))).isEqualTo("cover_search_quota_exhausted");

        clock.advance(Duration.ofMinutes(10));
        throttle.providerRemaining(30);
        search(throttle, me);

        throttle.providerRemaining(0);
        clock.advance(Duration.ofMinutes(59));
        assertThat(retryAfter(refused(() -> search(throttle, me)))).isEqualTo(60);
        clock.advance(Duration.ofMinutes(1));
        search(throttle, me);
    }

    @Test
    void requestsInFlightAreTakenFromWhatTheProviderSaidRemains() {
        CoverThrottle throttle = throttle(limits(45, 41, 20, 8, 5));
        throttle.providerRemaining(2);
        try (CoverThrottle.Reservation first = throttle.reserveChoice(me)) {
            first.attempt(); // made, not yet answered: the figure does not include it
            CoverException e = refused(() -> throttle.reserveChoice(UUID.randomUUID()));
            assertThat(code(e)).isEqualTo("cover_busy"); // it passes: not an hour's wait
            assertThat(retryAfter(e)).isEqualTo(1);
        }
        throttle.reserveChoice(me).close();

        throttle.providerRemaining(3);
        try (CoverThrottle.Reservation first = throttle.reserveSearch(me)) {
            first.attempt();
            assertThat(code(refused(() -> search(throttle, UUID.randomUUID())))).isEqualTo("cover_busy");
        }
        search(throttle, UUID.randomUUID());

        // The first request of a choice has been answered once the second starts: only one is outstanding.
        throttle.providerRemaining(5);
        try (CoverThrottle.Reservation choice = throttle.reserveChoice(me)) {
            choice.attempt();
            choice.attempt();
            throttle.providerRemaining(4);
            search(throttle, UUID.randomUUID());
        }
    }

    @Test
    void withTheUsersAndASharedLimitBothReachedTheLongerWaitAnswers() {
        CoverThrottle throttle = throttle(limits(8, 8, 20, 8, 2));
        for (int i = 0; i < 8; i++) {
            search(throttle, me); // the user's minute and everyone's hour, together
        }

        CoverException e = refused(() -> search(throttle, me));
        assertThat(code(e)).isEqualTo("cover_search_quota_exhausted");
        assertThat(retryAfter(e)).isEqualTo(3600);
    }

    @Test
    void aClockThatStepsBackDoesNotHoldTheLimitsForLonger() {
        CoverThrottle throttle = throttle(limits(2, 2, 10, 10, 2));
        search(throttle, me);
        search(throttle, me);
        clock.advance(Duration.ofHours(-5));

        assertThat(retryAfter(refused(() -> search(throttle, me)))).isEqualTo(3600);
        clock.advance(Duration.ofHours(1));
        search(throttle, me);
    }

    @Test
    void manyAtOnceNeverExceedTheTotal() throws Exception {
        CoverThrottle throttle = throttle(limits(45, 41, 20, 8, 20));
        ExecutorService executor = Executors.newFixedThreadPool(20);
        List<Callable<Boolean>> calls = new ArrayList<>();
        for (int i = 0; i < 200; i++) {
            calls.add(() -> {
                try {
                    choose(throttle, UUID.randomUUID());
                    return true;
                } catch (CoverException e) {
                    return false;
                }
            });
        }
        long admitted = executor.invokeAll(calls).stream().filter(f -> {
            try {
                return f.get();
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        }).count();
        executor.shutdown();

        assertThat(admitted).isEqualTo(22);
        assertThat(throttle.counted()).isEqualTo(44);
        assertThat(throttle.inFlight()).isZero();
    }
}
