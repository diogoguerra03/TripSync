package com.tripsync.places;

import static com.tripsync.places.PlaceSearchTestSupport.limits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.tripsync.places.PlaceSearchTestSupport.MutableClock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

class PlaceSearchThrottleTest {

    private static final UUID ANA = UUID.randomUUID();
    private static final UUID BEA = UUID.randomUUID();

    private final MutableClock clock = new MutableClock();

    private PlaceSearchThrottle throttle(int userMinute, int userDay, int second, int concurrent, int budget) {
        return new PlaceSearchThrottle(limits(userMinute, userDay, second, concurrent, budget), clock);
    }

    private static void admit(PlaceSearchThrottle throttle, UUID user) {
        throttle.acquire(user).close();
    }

    /** {status}:{code}:{Retry-After} of the refusal. */
    private static String refusal(PlaceSearchThrottle throttle, UUID user) {
        PlaceSearchException e = catchThrowableOfType(PlaceSearchException.class, () -> throttle.acquire(user));
        assertThat(e).as("refused").isNotNull();
        return e.getStatusCode().value() + ":" + e.getBody().getProperties().get("code") + ":"
                + e.getHeaders().getFirst("Retry-After");
    }

    @Test
    void aUsersMinuteIsLimitedAloneAndSlides() {
        PlaceSearchThrottle throttle = throttle(2, 100, 100, 10, 100);
        admit(throttle, ANA);
        clock.advance(Duration.ofSeconds(20));
        admit(throttle, ANA);

        assertThat(refusal(throttle, ANA)).isEqualTo("429:place_search_throttled:40");
        admit(throttle, BEA);
        clock.advance(Duration.ofSeconds(39));
        assertThat(refusal(throttle, ANA)).isEqualTo("429:place_search_throttled:1");
        clock.advance(Duration.ofSeconds(1));
        admit(throttle, ANA);
        assertThat(refusal(throttle, ANA)).isEqualTo("429:place_search_throttled:20");
    }

    @Test
    void aUsersDayIsAnyTwentyFourHoursNotACalendarDay() {
        PlaceSearchThrottle throttle = throttle(100, 2, 100, 10, 100);
        admit(throttle, ANA); // 23:59 UTC
        clock.advance(Duration.ofMinutes(2));
        admit(throttle, ANA);

        // Past midnight UTC, still refused.
        assertThat(refusal(throttle, ANA)).isEqualTo("429:place_search_throttled:" + (86_400 - 120));
        admit(throttle, BEA);
        clock.advance(Duration.ofDays(1).minusMinutes(2));
        admit(throttle, ANA);
        assertThat(refusal(throttle, ANA)).isEqualTo("429:place_search_throttled:120");
    }

    @Test
    void theDailyBudgetIsSharedAndItsEntriesAreAllTheStateThereIs() {
        PlaceSearchThrottle throttle = throttle(100, 100, 100, 10, 3);
        admit(throttle, ANA);
        admit(throttle, BEA);
        admit(throttle, UUID.randomUUID());

        assertThat(refusal(throttle, ANA)).isEqualTo("503:place_search_quota_exhausted:86400");
        assertThat(refusal(throttle, UUID.randomUUID())).startsWith("503:place_search_quota_exhausted:");
        // Many distinct users cannot grow the state past the budget, nor push anyone's count out of it.
        for (int i = 0; i < 100; i++) {
            catchThrowableOfType(PlaceSearchException.class, () -> throttle.acquire(UUID.randomUUID()));
        }
        assertThat(throttle.tracked()).isEqualTo(3);

        clock.advance(Duration.ofDays(1).minusSeconds(1));
        assertThat(refusal(throttle, BEA)).isEqualTo("503:place_search_quota_exhausted:1");
        clock.advance(Duration.ofSeconds(1));
        admit(throttle, BEA);
        assertThat(throttle.tracked()).isEqualTo(1);
    }

    @Test
    void everyoneTogetherIsLimitedPerSecond() {
        PlaceSearchThrottle throttle = throttle(100, 100, 2, 10, 100);
        admit(throttle, ANA);
        admit(throttle, BEA);

        assertThat(refusal(throttle, UUID.randomUUID())).isEqualTo("503:place_search_busy:1");
        clock.advance(Duration.ofMillis(999));
        assertThat(refusal(throttle, ANA)).startsWith("503:place_search_busy:");
        clock.advance(Duration.ofMillis(1));
        admit(throttle, ANA);
    }

    @Test
    void requestsInFlightAreLimitedAndAPermitIsReturnedOnceOnly() {
        PlaceSearchThrottle throttle = throttle(100, 100, 100, 2, 100);
        PlaceSearchThrottle.Permit first = throttle.acquire(ANA);
        throttle.acquire(BEA);

        assertThat(refusal(throttle, ANA)).isEqualTo("503:place_search_busy:1");
        first.close();
        first.close();
        assertThat(throttle.inFlight()).isEqualTo(1);
        throttle.acquire(ANA);
        assertThat(refusal(throttle, ANA)).startsWith("503:place_search_busy:");
    }

    @Test
    void whenSeveralLastingLimitsAreReachedTheLongestWaitAnswers() {
        PlaceSearchThrottle mine = throttle(2, 2, 100, 10, 100);
        admit(mine, ANA);
        admit(mine, ANA);
        assertThat(refusal(mine, ANA)).isEqualTo("429:place_search_throttled:86400");

        PlaceSearchThrottle budget = throttle(1, 100, 100, 10, 1);
        admit(budget, ANA);
        assertThat(refusal(budget, ANA)).isEqualTo("503:place_search_quota_exhausted:86400");
    }

    @Test
    void aClockSteppingBackKeepsTheCountsWithoutHoldingTheShortWindowsClosed() {
        PlaceSearchThrottle throttle = throttle(3, 100, 2, 10, 100);
        admit(throttle, ANA);
        admit(throttle, ANA);

        clock.advance(Duration.ofMinutes(-10));
        assertThat(refusal(throttle, BEA)).isEqualTo("503:place_search_busy:1"); // as if made just now
        clock.advance(Duration.ofSeconds(1));
        admit(throttle, ANA);

        assertThat(refusal(throttle, ANA)).isEqualTo("429:place_search_throttled:59");
        assertThat(throttle.tracked()).isEqualTo(3);
    }

    @Test
    void theWaitIsTheCallersOwnRoundedUp() {
        PlaceSearchThrottle throttle = throttle(100, 1, 100, 10, 100);
        admit(throttle, BEA);
        clock.advance(Duration.ofHours(1));
        admit(throttle, ANA);
        clock.advance(Duration.ofMillis(500));

        assertThat(refusal(throttle, ANA)).isEqualTo("429:place_search_throttled:86400");
        assertThat(refusal(throttle, BEA)).isEqualTo("429:place_search_throttled:" + (82_800));
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void aThresholdIsReportedAgainAfterTheUseHasFallenBelowIt(CapturedOutput output) {
        PlaceSearchThrottle throttle = throttle(100, 100, 100, 10, 2);
        admit(throttle, ANA);
        clock.advance(Duration.ofDays(1));
        admit(throttle, ANA);
        clock.advance(Duration.ofDays(1));
        admit(throttle, ANA);

        assertThat(output.getAll().split("used 50%", -1)).hasSizeGreaterThan(2);
    }

    @Test
    void whatIsRefusedConsumesNothing() {
        PlaceSearchThrottle throttle = throttle(2, 100, 100, 1, 100);
        PlaceSearchThrottle.Permit held = throttle.acquire(ANA);
        for (int i = 0; i < 20; i++) {
            refusal(throttle, ANA); // busy
        }
        held.close();

        admit(throttle, ANA);
        assertThat(throttle.tracked()).isEqualTo(2);
    }

    @Test
    void concurrentCallersNeverGetPastAnyLimit() throws Exception {
        PlaceSearchThrottle budget = throttle(1000, 1000, 100, 100, 25);
        PlaceSearchThrottle mine = throttle(7, 1000, 100, 100, 1000);
        PlaceSearchThrottle flights = throttle(1000, 1000, 100, 3, 1000);
        ExecutorService pool = Executors.newFixedThreadPool(16);
        try {
            assertThat(admitted(pool, budget, false)).isEqualTo(25);
            assertThat(admitted(pool, mine, false)).isEqualTo(7);
            assertThat(admitted(pool, flights, true)).isEqualTo(3);
        } finally {
            pool.shutdownNow();
        }
    }

    private static int admitted(ExecutorService pool, PlaceSearchThrottle throttle, boolean hold) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger admitted = new AtomicInteger();
        List<Future<?>> all = new ArrayList<>();
        for (int i = 0; i < 64; i++) {
            all.add(pool.submit(() -> {
                start.await();
                try {
                    PlaceSearchThrottle.Permit permit = throttle.acquire(ANA);
                    admitted.incrementAndGet();
                    if (!hold) {
                        permit.close();
                    }
                } catch (PlaceSearchException refused) {
                    // expected for most
                }
                return null;
            }));
        }
        start.countDown();
        for (Future<?> one : all) {
            one.get();
        }
        return admitted.get();
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void theBudgetThresholdsAreReportedOnceEachWithNumbersOnly(CapturedOutput output) {
        PlaceSearchThrottle throttle = throttle(100, 100, 100, 10, 10);
        for (int i = 0; i < 10; i++) {
            admit(throttle, ANA);
        }
        refusal(throttle, ANA);

        assertThat(output.getAll()).containsOnlyOnce("used 50%").containsOnlyOnce("used 80%")
                .containsOnlyOnce("used 100%").doesNotContain(ANA.toString());
    }
}
