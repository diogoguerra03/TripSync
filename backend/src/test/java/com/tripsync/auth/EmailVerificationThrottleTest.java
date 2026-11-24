package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** The throttle's rules with a fake clock: no sleeps, no network, no database. */
class EmailVerificationThrottleTest {

    /** A clock the test moves by hand. */
    static final class TestClock extends Clock {
        private volatile Instant now = Instant.parse("2030-01-01T00:00:00Z");

        void advance(Duration d) {
            now = now.plus(d);
        }

        @Override
        public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    private final TestClock clock = new TestClock();

    private EmailVerificationThrottle throttle(int perUser, int maxUsers, int concurrent, int perMinute) {
        return new EmailVerificationThrottle(
                new EmailVerificationThrottleProperties(perUser, maxUsers, concurrent, perMinute), clock);
    }

    private static long retryAfter(Throwable t) {
        assertThat(t).isInstanceOf(VerificationThrottledException.class);
        return Long.parseLong(((VerificationThrottledException) t).getHeaders().getFirst("Retry-After"));
    }

    /** Admits and immediately releases. */
    private static void attempt(EmailVerificationThrottle throttle, UUID user) {
        throttle.acquire(user).close();
    }

    // ---- defaults and validation

    @Test
    void defaultsAreConservativeAndValid() {
        EmailVerificationThrottleProperties p = new EmailVerificationThrottleProperties(null, null, null, null);

        assertThat(p.perUserPerMinute()).isEqualTo(30);
        assertThat(p.maxTrackedUsers()).isEqualTo(10_000);
        assertThat(p.globalConcurrent()).isEqualTo(20);
        assertThat(p.globalPerMinute()).isEqualTo(120);
        assertThatCode(p::validate).doesNotThrowAnyException();
    }

    @Test
    void startupValidationRejectsOutOfRangeValues() {
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(0, null, null, null).validate())
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("per-user-per-minute");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(301, null, null, 5000).validate())
                .hasMessageContaining("per-user-per-minute");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(null, 99, null, null).validate())
                .hasMessageContaining("max-tracked-users");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(null, 100_001, null, null).validate())
                .hasMessageContaining("max-tracked-users");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(null, null, 0, null).validate())
                .hasMessageContaining("global-concurrent");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(null, null, 201, null).validate())
                .hasMessageContaining("global-concurrent");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(null, null, null, 0).validate())
                .hasMessageContaining("global-per-minute");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(50, null, null, 40).validate())
                .hasMessageContaining("must not exceed");
        assertThatCode(() -> new EmailVerificationThrottleProperties(1, 100, 1, 1).validate()).doesNotThrowAnyException();
    }

    @Test
    void individualMaximumsAreAcceptedAndOneAboveIsRejected() {
        assertThatCode(() -> new EmailVerificationThrottleProperties(300, 3_333, 200, 10_000).validate())
                .doesNotThrowAnyException();
        assertThatCode(() -> new EmailVerificationThrottleProperties(10, 100_000, null, null).validate())
                .doesNotThrowAnyException();
        assertThatCode(() -> new EmailVerificationThrottleProperties(null, null, null, 10_000).validate())
                .doesNotThrowAnyException();

        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(301, 100, 200, 10_000).validate())
                .hasMessageContaining("per-user-per-minute").hasMessageContaining("300");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(10, 100_001, null, null).validate())
                .hasMessageContaining("max-tracked-users").hasMessageContaining("100000");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(null, null, 201, null).validate())
                .hasMessageContaining("global-concurrent");
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(null, null, null, 10_001).validate())
                .hasMessageContaining("global-per-minute").hasMessageContaining("10000");
    }

    @Test
    void combinedCapacityCeilingIsEnforced() {
        // exactly 1,000,000 stored timestamps in the worst case: accepted
        assertThatCode(() -> new EmailVerificationThrottleProperties(100, 10_000, null, null).validate())
                .doesNotThrowAnyException();
        assertThatCode(() -> new EmailVerificationThrottleProperties(10, 100_000, null, null).validate())
                .doesNotThrowAnyException();
        // 101 x 9901 = 1,000,001: one above the ceiling
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(101, 9_901, null, null).validate())
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("per-user-per-minute").hasMessageContaining("max-tracked-users")
                .hasMessageContaining("1000000");
        // pathological: both individual maximums at once (30,000,000)
        assertThatThrownBy(() -> new EmailVerificationThrottleProperties(300, 100_000, 200, 10_000).validate())
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("must not exceed 1000000");
    }

    @Test
    void validationMessagesOnlyCarryPropertyNamesAndBounds() {
        for (EmailVerificationThrottleProperties bad : new EmailVerificationThrottleProperties[] {
                new EmailVerificationThrottleProperties(0, null, null, null),
                new EmailVerificationThrottleProperties(null, 123_456_789, null, null),
                new EmailVerificationThrottleProperties(null, null, 987_654, null),
                new EmailVerificationThrottleProperties(null, null, null, 876_543),
                new EmailVerificationThrottleProperties(250, 99_999, null, null)}) {
            assertThatThrownBy(bad::validate).isInstanceOf(IllegalStateException.class)
                    .hasMessageStartingWith("tripsync.auth.email-verification.throttle.")
                    .hasMessageNotContaining("123456789").hasMessageNotContaining("987654")
                    .hasMessageNotContaining("876543").hasMessageNotContaining("99999");
        }
    }

    // ---- per user

    @Test
    void exactlyNAttemptsPerMinuteAreAllowedAndTheNPlusFirstIsThrottledWithTheTimeUntilTheOldestLeaves() {
        EmailVerificationThrottle throttle = throttle(5, 100, 20, 1000);
        UUID user = UUID.randomUUID();
        for (int i = 0; i < 5; i++) {
            attempt(throttle, user);
            clock.advance(Duration.ofSeconds(1)); // attempts at t=0..4 s
        }
        // now t=5 s: the oldest (t=0) leaves the window at t=60 s: 55 s left
        assertThatThrownBy(() -> throttle.acquire(user)).satisfies(t -> assertThat(retryAfter(t)).isEqualTo(55));

        clock.advance(Duration.ofMillis(54_001)); // t=59.001 s: 0.999 s left, rounded up to 1
        assertThatThrownBy(() -> throttle.acquire(user)).satisfies(t -> assertThat(retryAfter(t)).isEqualTo(1));
    }

    @Test
    void theWindowRollsOverSoTheBudgetReturnsExactlyWhenTheOldestAttemptLeaves() {
        EmailVerificationThrottle throttle = throttle(2, 100, 20, 1000);
        UUID user = UUID.randomUUID();
        attempt(throttle, user); // t=0
        clock.advance(Duration.ofSeconds(30));
        attempt(throttle, user); // t=30 s
        clock.advance(Duration.ofSeconds(29)); // t=59 s
        assertThatThrownBy(() -> throttle.acquire(user)).isInstanceOf(VerificationThrottledException.class);

        clock.advance(Duration.ofSeconds(1)); // t=60 s: the first attempt is exactly one window old and has left
        attempt(throttle, user);
        // only the attempt at t=30 s and the new one count now: full again until t=90 s
        assertThatThrownBy(() -> throttle.acquire(user)).satisfies(t -> assertThat(retryAfter(t)).isEqualTo(30));
        clock.advance(Duration.ofSeconds(30)); // t=90 s
        attempt(throttle, user);
    }

    @Test
    void aThrottledAttemptConsumesNothing() {
        EmailVerificationThrottle throttle = throttle(1, 100, 20, 1000);
        UUID user = UUID.randomUUID();
        attempt(throttle, user);
        for (int i = 0; i < 10; i++) {
            assertThatThrownBy(() -> throttle.acquire(user)).isInstanceOf(VerificationThrottledException.class);
        }
        clock.advance(Duration.ofSeconds(60)); // one window after the single admitted attempt
        attempt(throttle, user); // the rejected attempts did not extend the block
    }

    @Test
    void usersAreIsolatedFromEachOther() {
        EmailVerificationThrottle throttle = throttle(3, 100, 20, 1000);
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            attempt(throttle, a);
        }
        assertThatThrownBy(() -> throttle.acquire(a)).isInstanceOf(VerificationThrottledException.class);

        for (int i = 0; i < 3; i++) {
            attempt(throttle, b);
        }
        assertThatThrownBy(() -> throttle.acquire(b)).isInstanceOf(VerificationThrottledException.class);
    }

    @Test
    void aBackwardsClockStepNeverProducesAnHugeOrNonPositiveRetryAfter() {
        EmailVerificationThrottle throttle = throttle(1, 100, 20, 1000);
        UUID user = UUID.randomUUID();
        attempt(throttle, user);
        clock.advance(Duration.ofHours(-5));

        assertThatThrownBy(() -> throttle.acquire(user)).satisfies(t -> assertThat(retryAfter(t)).isBetween(1L, 60L));
    }

    // ---- global rate

    @Test
    void theGlobalRateLimitAppliesAcrossUsersWithRetryAfterFromItsOwnWindow() {
        EmailVerificationThrottle throttle = throttle(10, 100, 20, 4);
        for (int i = 0; i < 4; i++) {
            attempt(throttle, UUID.randomUUID());
            clock.advance(Duration.ofSeconds(10)); // t=0,10,20,30 s
        }
        // t=40 s: the oldest global attempt (t=0) leaves at t=60 s: 20 s left
        assertThatThrownBy(() -> throttle.acquire(UUID.randomUUID()))
                .satisfies(t -> assertThat(retryAfter(t)).isEqualTo(20));
        clock.advance(Duration.ofSeconds(20));
        attempt(throttle, UUID.randomUUID());
    }

    @Test
    void aUserThrottledLocallyDoesNotSpendGlobalBudget() {
        EmailVerificationThrottle throttle = throttle(1, 100, 20, 2);
        UUID noisy = UUID.randomUUID();
        attempt(throttle, noisy);
        for (int i = 0; i < 20; i++) {
            assertThatThrownBy(() -> throttle.acquire(noisy)).isInstanceOf(VerificationThrottledException.class);
        }
        attempt(throttle, UUID.randomUUID()); // the second global slot is still free
    }

    // ---- concurrency cap and permits

    @Test
    void theConcurrencyCapRefusesExtraCallersWithoutBlockingAndAReleasedPermitFreesASlot() {
        EmailVerificationThrottle throttle = throttle(30, 100, 2, 1000);
        EmailVerificationThrottle.Permit first = throttle.acquire(UUID.randomUUID());
        EmailVerificationThrottle.Permit second = throttle.acquire(UUID.randomUUID());
        assertThat(throttle.inFlight()).isEqualTo(2);

        assertThatThrownBy(() -> throttle.acquire(UUID.randomUUID())).satisfies(t ->
                assertThat(retryAfter(t)).isEqualTo(EmailVerificationThrottle.CONCURRENCY_RETRY_SECONDS));

        first.close();
        first.close(); // idempotent: must not release a second slot
        assertThat(throttle.inFlight()).isEqualTo(1);
        EmailVerificationThrottle.Permit third = throttle.acquire(UUID.randomUUID());
        assertThatThrownBy(() -> throttle.acquire(UUID.randomUUID())).isInstanceOf(VerificationThrottledException.class);
        second.close();
        third.close();
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void aRefusedAttemptByConcurrencyDoesNotConsumeThePerUserOrGlobalBudget() {
        EmailVerificationThrottle throttle = throttle(1, 100, 1, 2);
        EmailVerificationThrottle.Permit held = throttle.acquire(UUID.randomUUID());
        UUID user = UUID.randomUUID();
        assertThatThrownBy(() -> throttle.acquire(user)).isInstanceOf(VerificationThrottledException.class);
        held.close();

        attempt(throttle, user); // neither the user's single slot nor the 2nd global slot was spent
    }

    @Test
    void manyThreadsNeverExceedTheConcurrencyCapAndAllPermitsComeBack() throws Exception {
        EmailVerificationThrottle throttle = throttle(1000, 1000, 5, 100_000);
        AtomicInteger inside = new AtomicInteger();
        AtomicInteger maxInside = new AtomicInteger();
        AtomicInteger throttled = new AtomicInteger();
        ExecutorService pool = Executors.newFixedThreadPool(16);
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < 16; i++) {
                futures.add(pool.submit(() -> {
                    go.await();
                    for (int n = 0; n < 200; n++) {
                        try (EmailVerificationThrottle.Permit ignored = throttle.acquire(UUID.randomUUID())) {
                            int now = inside.incrementAndGet();
                            maxInside.accumulateAndGet(now, Math::max);
                            Thread.onSpinWait();
                            inside.decrementAndGet();
                        } catch (VerificationThrottledException e) {
                            throttled.incrementAndGet();
                        }
                    }
                    return null;
                }));
            }
            go.countDown();
            for (Future<?> f : futures) {
                f.get(30, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }
        assertThat(maxInside.get()).isLessThanOrEqualTo(5);
        assertThat(throttle.inFlight()).isZero();
    }

    // ---- bounded state and eviction

    @Test
    void theStateIsBoundedWhateverTheNumberOfUsers() {
        EmailVerificationThrottle throttle = throttle(30, 100, 20, 100_000);
        for (int i = 0; i < 5_000; i++) {
            attempt(throttle, UUID.randomUUID());
        }

        assertThat(throttle.trackedUsers()).isEqualTo(100);
    }

    @Test
    void evictionOnlyResetsTheEvictedUsersBudgetAndLeastRecentlyUsedUsersGoFirst() {
        EmailVerificationThrottle throttle = throttle(1, 100, 20, 100_000);
        UUID victim = UUID.randomUUID();
        UUID active = UUID.randomUUID();
        attempt(throttle, victim);
        attempt(throttle, active);
        assertThatThrownBy(() -> throttle.acquire(victim)).isInstanceOf(VerificationThrottledException.class); // touches victim
        for (int i = 0; i < 99; i++) { // 101 users in total with a bound of 100: the least recently used (active) goes
            attempt(throttle, UUID.randomUUID());
        }

        assertThat(throttle.trackedUsers()).isEqualTo(100);
        assertThatThrownBy(() -> throttle.acquire(victim)).isInstanceOf(VerificationThrottledException.class); // kept
        attempt(throttle, active); // evicted: its budget restarted (only its own)
    }

    @Test
    void floodingTheUserMapToEvictAnEntryCannotEvadeTheGlobalLimit() {
        EmailVerificationThrottle throttle = throttle(1, 100, 20, 150);
        UUID target = UUID.randomUUID();
        attempt(throttle, target);
        for (int i = 0; i < 100; i++) { // evicts the target's entry...
            attempt(throttle, UUID.randomUUID());
        }
        assertThat(throttle.trackedUsers()).isEqualTo(100);
        attempt(throttle, target); // ...which resets ITS budget (101 + 1 = 102 admitted attempts so far)...
        for (int i = 0; i < 48; i++) {
            attempt(throttle, UUID.randomUUID());
        }

        // ...but 150 attempts were admitted in the window: the global limit holds for everybody, evicted or not
        assertThatThrownBy(() -> throttle.acquire(UUID.randomUUID())).isInstanceOf(VerificationThrottledException.class);
        assertThatThrownBy(() -> throttle.acquire(target)).isInstanceOf(VerificationThrottledException.class);
        assertThat(throttle.trackedUsers()).isLessThanOrEqualTo(100);
    }

    @Test
    void aNullUserIsRefusedByAnExceptionNotAdmitted() {
        EmailVerificationThrottle throttle = throttle(30, 100, 20, 1000);

        assertThatThrownBy(() -> throttle.acquire(null)).isNotInstanceOf(VerificationThrottledException.class);
        assertThat(throttle.inFlight()).isZero();
    }
}
