package com.tripsync.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.tripsync.ai.AiLimitException.Reason;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
class AiBudgetTest {

    private static final UUID ANA = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID RUI = UUID.fromString("00000000-0000-0000-0000-00000000000b");
    private static final UUID EVA = UUID.fromString("00000000-0000-0000-0000-00000000000c");

    private final AiTestSupport.MutableClock clock = new AiTestSupport.MutableClock();
    private final AiTestSupport.Props props = new AiTestSupport.Props();

    private AiBudget budget() {
        return new AiBudget(props.build(), clock);
    }

    private static void use(AiBudget budget, UUID user, long tokens) {
        budget.admit(user, tokens).close();
    }

    private static AiLimitException refused(AiBudget budget, UUID user, long tokens) {
        AiLimitException refusal =
                catchThrowableOfType(AiLimitException.class, () -> budget.admit(user, tokens).close());
        assertThat(refusal).isNotNull();
        return refusal;
    }

    private static void assertRefused(AiBudget budget, UUID user, long tokens, Reason reason, long seconds) {
        AiLimitException refusal = refused(budget, user, tokens);
        assertThat(refusal.reason()).isEqualTo(reason);
        assertThat(refusal.retryAfterSeconds()).isEqualTo(seconds);
    }

    @Test
    void aUserHasSoManyRequestsAMinuteAndOthersAreNotAffected() {
        props.userMinute = 2;
        AiBudget budget = budget();
        use(budget, ANA, 1);
        clock.advance(Duration.ofSeconds(10));
        use(budget, ANA, 1);

        assertRefused(budget, ANA, 1, Reason.USER_REQUESTS, 50);
        use(budget, RUI, 1);
        clock.advance(Duration.ofSeconds(50));
        use(budget, ANA, 1);
        assertThat(budget.usedTokens()).as("what was refused was not counted").isEqualTo(4);
    }

    @Test
    void aUserHasSoManyRequestsInAnyDayAndTheLongestWaitAnswers() {
        props.userMinute = 2;
        props.userDay = 2;
        AiBudget budget = budget();
        use(budget, ANA, 1);
        clock.advance(Duration.ofHours(1));
        use(budget, ANA, 1);

        assertRefused(budget, ANA, 1, Reason.USER_REQUESTS, Duration.ofHours(23).toSeconds());
        clock.advance(Duration.ofHours(23));
        use(budget, ANA, 1);
    }

    @Test
    void everyoneTogetherHasSoManyRequests() {
        props.globalMinute = 2;
        props.globalDay = 3;
        AiBudget budget = budget();
        use(budget, ANA, 1);
        use(budget, RUI, 1);
        assertRefused(budget, EVA, 1, Reason.GLOBAL_REQUESTS, 60);

        clock.advance(Duration.ofMinutes(1));
        use(budget, EVA, 1);
        assertRefused(budget, EVA, 1, Reason.GLOBAL_REQUESTS, Duration.ofDays(1).minusMinutes(1).toSeconds());
    }

    @Test
    void tokensAreReservedPerUserAndForEveryone() {
        props.userTokens = 40_000L;
        props.globalTokens = 60_000L;
        AiBudget budget = budget();
        use(budget, ANA, 30_000);
        clock.advance(Duration.ofHours(2));

        assertRefused(budget, ANA, 10_001, Reason.USER_TOKENS, Duration.ofHours(22).toSeconds());
        use(budget, ANA, 10_000);
        assertRefused(budget, RUI, 20_001, Reason.GLOBAL_TOKENS, Duration.ofHours(22).toSeconds());
        use(budget, RUI, 20_000);
        assertThat(budget.usedTokens()).isEqualTo(60_000);
        clock.advance(Duration.ofHours(24));
        use(budget, ANA, 40_000);
        assertThat(budget.usedTokens()).isEqualTo(40_000);
    }

    @Test
    void aReservationAboveAWholeBudgetIsRefused() {
        props.userTokens = 40_000L;

        assertRefused(budget(), ANA, 40_001, Reason.USER_TOKENS, 86_400);
        assertRefused(budget(), ANA, -1, Reason.USER_TOKENS, 86_400);
    }

    @Test
    void settlingReplacesTheReservationUpOrDown() {
        props.userTokens = 40_000L;
        AiBudget budget = budget();
        try (AiBudget.Admission admission = budget.admit(ANA, 40_000)) {
            admission.settle(1_000);
        }
        assertThat(budget.usedTokens()).isEqualTo(1_000);

        try (AiBudget.Admission admission = budget.admit(ANA, 100)) {
            admission.settle(50_000);
        }
        assertThat(budget.usedTokens()).isEqualTo(51_000);
        assertThat(refused(budget, ANA, 1).reason()).isEqualTo(Reason.USER_TOKENS);
    }

    @Test
    void closingWithoutSettlingKeepsTheReservation() {
        AiBudget budget = budget();
        use(budget, ANA, 5_000);

        assertThat(budget.usedTokens()).isEqualTo(5_000);
        assertThat(budget.inFlight()).isZero();
    }

    @Test
    void cancellingCountsNothingNotEvenTheRequest() {
        props.userMinute = 1;
        AiBudget budget = budget();
        try (AiBudget.Admission admission = budget.admit(ANA, 5_000)) {
            admission.cancel();
        }

        assertThat(budget.usedTokens()).isZero();
        use(budget, ANA, 1);
    }

    @Test
    void requestsInFlightAreLimitedPerUserAndForEveryone() {
        props.globalConcurrent = 2;
        AiBudget budget = budget();
        AiBudget.Admission ana = budget.admit(ANA, 1);
        assertRefused(budget, ANA, 1, Reason.USER_BUSY, 1);
        AiBudget.Admission rui = budget.admit(RUI, 1);
        assertRefused(budget, EVA, 1, Reason.BUSY, 1);

        ana.close();
        ana.close();
        assertThat(budget.inFlight()).isEqualTo(1);
        AiBudget.Admission eva = budget.admit(EVA, 1);
        assertRefused(budget, ANA, 1, Reason.BUSY, 1);
        rui.close();
        eva.close();
        assertThat(budget.inFlight()).isZero();
    }

    @Test
    void aRequestStillInFlightAfterADayStillHoldsItsPlace() {
        AiBudget budget = budget();
        try (AiBudget.Admission admission = budget.admit(ANA, 100)) {
            clock.advance(Duration.ofDays(2));
            assertThat(refused(budget, ANA, 1).reason()).isEqualTo(Reason.USER_BUSY);
            admission.settle(100);
        }
        assertThat(budget.usedTokens()).isZero();
    }

    @Test
    void aClockSteppingBackDoesNotCloseTheWindowsForLonger() {
        props.userMinute = 1;
        AiBudget budget = budget();
        use(budget, ANA, 1);
        clock.advance(Duration.ofHours(-5));

        assertRefused(budget, ANA, 1, Reason.USER_REQUESTS, 60);
    }

    @Test
    void theAlertsAreGivenOnceAndARefusalForEveryoneIsSaidOnceAnHour(CapturedOutput output) {
        props.userTokens = 40_000L;
        props.globalTokens = 40_000L;
        props.userMinute = 60;
        props.userDay = 1000;
        props.globalMinute = 600;
        AiBudget budget = budget();
        use(budget, ANA, 18_000);
        // Reserved above 50% and settled back below it, again and again: one warning.
        for (int i = 0; i < 5; i++) {
            try (AiBudget.Admission admission = budget.admit(ANA, 3_000)) {
                admission.settle(10);
            }
        }
        assertThat(output.getAll()).containsOnlyOnce("AI has used 50%");

        assertThat(refused(budget, RUI, 39_000).reason()).isEqualTo(Reason.GLOBAL_TOKENS);
        refused(budget, RUI, 39_000);
        assertThat(output.getAll()).containsOnlyOnce("AI is refusing requests for everyone: GLOBAL_TOKENS");

        clock.advance(Duration.ofHours(1));
        refused(budget, RUI, 39_000);
        assertThat(output.getAll().split("refusing requests for everyone", -1)).hasSize(3);
    }

    @Test
    void manyThreadsNeverPassTheConcurrencyLimit() throws Exception {
        props.globalConcurrent = 3;
        props.globalMinute = 600;
        AiBudget budget = budget();
        ExecutorService threads = Executors.newFixedThreadPool(24);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch tried = new CountDownLatch(24);
        List<UUID> admitted = new CopyOnWriteArrayList<>();
        try {
            for (int i = 0; i < 24; i++) {
                UUID user = new UUID(1, i);
                threads.execute(() -> {
                    try (AiBudget.Admission ignored = budget.admit(user, 1)) {
                        admitted.add(user);
                        tried.countDown();
                        release.await(10, TimeUnit.SECONDS);
                    } catch (AiLimitException e) {
                        tried.countDown();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                });
            }
            assertThat(tried.await(10, TimeUnit.SECONDS)).isTrue();
            assertThat(admitted).hasSize(3);
        } finally {
            release.countDown();
            threads.shutdown();
        }
        assertThat(threads.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        assertThat(budget.inFlight()).isZero();
    }
}
