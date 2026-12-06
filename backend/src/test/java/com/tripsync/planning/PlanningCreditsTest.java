package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.planning.PlanningCredits.Decision;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
class PlanningCreditsTest {

    private static final UUID A = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID B = UUID.fromString("00000000-0000-0000-0000-00000000000b");

    static final class MutableClock extends Clock {
        long millis = Instant.parse("2026-06-01T00:00:00Z").toEpochMilli();

        void advance(Duration d) {
            millis += d.toMillis();
        }

        @Override
        public long millis() {
            return millis;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(millis);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    private final MutableClock clock = new MutableClock();

    @Test
    void aUserHasSoManyCreditsADayAndOthersAreNotAffected() {
        PlanningCredits credits = new PlanningCredits(300, 30, clock);

        for (int i = 0; i < 5; i++) {
            assertThat(credits.reserve(A, 6).charge()).isNotNull();
        }
        Decision refused = credits.reserve(A, 6);

        assertThat(refused.charge()).isNull();
        assertThat(refused.refusal().everyone()).isFalse();
        assertThat(refused.refusal().retryAfterSeconds()).isEqualTo(86_400);
        assertThat(credits.reserve(B, 6).charge()).isNotNull();
        assertThat(credits.spent(A)).isEqualTo(30);
    }

    @Test
    void everyoneTogetherHasSoManyCreditsADay() {
        PlanningCredits credits = new PlanningCredits(12, 12, clock);

        assertThat(credits.reserve(A, 6).charge()).isNotNull();
        clock.advance(Duration.ofHours(1));
        assertThat(credits.reserve(B, 6).charge()).isNotNull();
        Decision refused = credits.reserve(UUID.randomUUID(), 1);

        assertThat(refused.refusal().everyone()).isTrue();
        // The first reservation ages out 23 hours from now.
        assertThat(refused.refusal().retryAfterSeconds()).isEqualTo(Duration.ofHours(23).toSeconds());
        clock.advance(Duration.ofHours(23).plusSeconds(1));
        assertThat(credits.reserve(UUID.randomUUID(), 6).charge()).isNotNull();
    }

    @Test
    void theLongerWaitAnswersSoARetryIsNotRefusedAgainAtOnce() {
        PlanningCredits credits = new PlanningCredits(10, 6, clock);
        assertThat(credits.reserve(A, 6).charge()).isNotNull();
        clock.advance(Duration.ofHours(20));
        assertThat(credits.reserve(B, 4).charge()).isNotNull();

        // A is over their day (4 hours to wait) and the budget is full (4 hours too): the same, so everyone.
        Decision refused = credits.reserve(A, 6);
        assertThat(refused.charge()).isNull();
        assertThat(refused.refusal().retryAfterSeconds()).isEqualTo(Duration.ofHours(4).toSeconds());
    }

    @Test
    void settlingGivesBackWhatWasNeverSent() {
        PlanningCredits credits = new PlanningCredits(300, 30, clock);
        Decision decision = credits.reserve(A, 6);

        credits.settle(decision.charge(), 2);

        assertThat(credits.spent()).isEqualTo(2);
        assertThat(credits.spent(A)).isEqualTo(2);
    }

    @Test
    void settlingToNothingForgetsTheCharge() {
        PlanningCredits credits = new PlanningCredits(300, 30, clock);

        credits.settle(credits.reserve(A, 6).charge(), 0);

        assertThat(credits.spent()).isZero();
        assertThat(credits.tracked()).isZero();
    }

    @Test
    void whatTheProviderChargedAboveTheReservationStandsAndLeavesLessForTheNext(CapturedOutput output) {
        PlanningCredits credits = new PlanningCredits(10, 10, clock);
        Decision decision = credits.reserve(A, 6);

        credits.settle(decision.charge(), 11);

        assertThat(credits.spent()).isEqualTo(11).isGreaterThan(6);
        assertThat(credits.reserve(B, 1).charge()).isNull();
        assertThat(output.getAll()).contains("100%");
    }

    @Test
    void thereAreAtMostAsManyChargesAsCredits() {
        PlanningCredits credits = new PlanningCredits(20, 20, clock);
        for (int i = 0; i < 200; i++) {
            credits.reserve(UUID.randomUUID(), 1);
        }

        assertThat(credits.tracked()).isEqualTo(20);
    }

    @Test
    void aClockSteppedBackDoesNotHoldTheWindowClosedForLonger() {
        PlanningCredits credits = new PlanningCredits(6, 6, clock);
        assertThat(credits.reserve(A, 6).charge()).isNotNull();
        clock.advance(Duration.ofHours(-5));

        Decision refused = credits.reserve(B, 1);

        // As if made now: it ages out a day from now, not a day and five hours.
        assertThat(refused.refusal().retryAfterSeconds()).isEqualTo(Duration.ofDays(1).toSeconds());
    }

    @Test
    void theAlertsAreGivenOnceEachTimeTheUseRisesAndAgainAfterItFell(CapturedOutput output) {
        PlanningCredits credits = new PlanningCredits(100, 100, clock);
        credits.settle(credits.reserve(A, 55).charge(), 55);
        credits.settle(credits.reserve(A, 1).charge(), 1);
        credits.settle(credits.reserve(A, 30).charge(), 30);
        credits.settle(credits.reserve(A, 14).charge(), 14);

        assertThat(output.getAll()).contains("50%", "80%", "100%");
        assertThat(output.getAll().split("daily credits", -1)).hasSize(4);
        assertThat(output.getAll()).doesNotContain(A.toString());
    }

    /** Concurrent generations reserve against the same limits: what is admitted never passes them. */
    @Test
    void manyThreadsNeverReserveMoreThanTheLimits() throws Exception {
        PlanningCredits credits = new PlanningCredits(300, 30, clock);
        List<UUID> users = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            users.add(UUID.randomUUID());
        }
        ExecutorService pool = Executors.newFixedThreadPool(16);
        CountDownLatch go = new CountDownLatch(1);
        AtomicInteger admitted = new AtomicInteger();
        List<java.util.concurrent.Future<?>> done = new ArrayList<>();
        for (int t = 0; t < 400; t++) {
            UUID user = users.get(t % users.size());
            done.add(pool.submit(() -> {
                go.await();
                if (credits.reserve(user, 6).charge() != null) {
                    admitted.addAndGet(6);
                }
                return null;
            }));
        }
        go.countDown();
        for (var future : done) {
            future.get();
        }
        pool.shutdown();

        assertThat(admitted.get()).isEqualTo(300).isEqualTo(credits.spent());
        users.forEach(user -> assertThat(credits.spent(user)).isLessThanOrEqualTo(30));
    }
}
