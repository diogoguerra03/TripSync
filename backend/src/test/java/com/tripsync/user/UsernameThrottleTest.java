package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.tripsync.auth.VerificationThrottledException;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class UsernameThrottleTest {

    private static final UUID A = UUID.fromString("aaaaaaaa-0000-0000-0000-000000000001");
    private static final UUID B = UUID.fromString("bbbbbbbb-0000-0000-0000-000000000002");

    private final MutableClock clock = new MutableClock(Instant.parse("2026-06-01T00:00:00Z"));

    private UsernameThrottle throttle(int perUser, int tracked, int global) {
        return new UsernameThrottle(new UsernameThrottleProperties(perUser, tracked, global), clock);
    }

    private static long retryAfter(Throwable t) {
        assertThat(t).isInstanceOf(UsernameThrottledException.class);
        return Long.parseLong(((UsernameThrottledException) t).getHeaders().getFirst("Retry-After"));
    }

    @Test
    void perUserLimitRejectsTheNextAttemptWithRetryAfterUntilTheOldestLeavesTheWindow() {
        UsernameThrottle t = throttle(3, 100, 1000);
        t.acquire(A);
        clock.advance(Duration.ofSeconds(10));
        t.acquire(A);
        t.acquire(A);
        assertThat(retryAfter(catchThrowable(() -> t.acquire(A)))).isEqualTo(50);
        t.acquire(B); // another user is unaffected
    }

    @Test
    void windowExpiryAdmitsAgainAndExactBoundaryCounts() {
        UsernameThrottle t = throttle(1, 100, 1000);
        t.acquire(A);
        clock.advance(Duration.ofMillis(59_999));
        assertThatThrownBy(() -> t.acquire(A)).isInstanceOf(UsernameThrottledException.class);
        clock.advance(Duration.ofMillis(1)); // exactly 60 s: the stamp has left the window
        t.acquire(A);
    }

    @Test
    void globalLimitAppliesAcrossUsersAndRejectedAttemptsConsumeNothing() {
        UsernameThrottle t = throttle(2, 100, 3);
        t.acquire(A);
        t.acquire(A);
        t.acquire(B);
        UUID c = UUID.randomUUID();
        assertThatThrownBy(() -> t.acquire(c)).isInstanceOf(UsernameThrottledException.class);
        assertThatThrownBy(() -> t.acquire(B)).isInstanceOf(UsernameThrottledException.class);
        clock.advance(Duration.ofSeconds(60));
        // the rejected attempts consumed nothing: the full budget is available again
        t.acquire(A);
        t.acquire(A);
        t.acquire(B);
    }

    @Test
    void perUserRuleAnswersBeforeGlobalAndRejectionDoesNotRecordGlobal() {
        UsernameThrottle t = throttle(1, 100, 2);
        t.acquire(A);
        assertThatThrownBy(() -> t.acquire(A)).isInstanceOf(UsernameThrottledException.class);
        t.acquire(B); // global had only 1 recorded: the rejected A attempt added nothing
    }

    @Test
    void trackedUserStateIsBoundedAndEvictionNeverResetsTheGlobalWindow() {
        UsernameThrottle t = throttle(1, 100, 10_000);
        for (int i = 0; i < 500; i++) {
            t.acquire(UUID.randomUUID());
        }
        assertThat(t.trackedUsers()).isEqualTo(100);

        UsernameThrottle g = throttle(1, 100, 150);
        for (int i = 0; i < 150; i++) {
            g.acquire(UUID.randomUUID()); // evicts per-user state all the time
        }
        assertThatThrownBy(() -> g.acquire(UUID.randomUUID())).isInstanceOf(UsernameThrottledException.class);
        assertThat(g.trackedUsers()).isEqualTo(100);
    }

    @Test
    void retryAfterIsBoundedToOneToSixtySecondsEvenIfTheClockMovesBackwards() {
        UsernameThrottle t = throttle(1, 100, 1000);
        t.acquire(A);
        clock.advance(Duration.ofSeconds(-3600));
        assertThat(retryAfter(catchThrowable(() -> t.acquire(A)))).isBetween(1L, 60L);
    }

    @Test
    void refusalIsTheUsernameCodeNotTheVerificationOne() {
        UsernameThrottle t = throttle(1, 100, 1000);
        t.acquire(A);
        Throwable thrown = catchThrowable(() -> t.acquire(A));
        UsernameThrottledException e = (UsernameThrottledException) thrown;
        assertThat(e.getStatusCode().value()).isEqualTo(429);
        assertThat(e.getBody().getProperties()).containsEntry("code", "username_throttled");
        assertThat(thrown).isNotInstanceOf(VerificationThrottledException.class);
    }

    @Test
    void anonymousKeyIsRefused() {
        assertThatThrownBy(() -> throttle(1, 100, 10).acquire(null)).isInstanceOf(NullPointerException.class);
    }

    // ---- properties

    @Test
    void defaultsAreTwentyPerUserThreeHundredGlobalAndValid() {
        UsernameThrottleProperties p = new UsernameThrottleProperties(null, null, null);
        assertThat(p.perUserPerMinute()).isEqualTo(20);
        assertThat(p.globalPerMinute()).isEqualTo(300);
        assertThat(p.maxTrackedUsers()).isEqualTo(10_000);
        p.validate();
    }

    @Test
    void boundsAreEnforcedAtStartup() {
        assertInvalid(0, 10_000, 300, "per-user-per-minute");
        assertInvalid(301, 10_000, 1000, "per-user-per-minute");
        assertInvalid(20, 99, 300, "max-tracked-users");
        assertInvalid(20, 100_001, 300, "max-tracked-users");
        assertInvalid(20, 10_000, 0, "global-per-minute");
        assertInvalid(20, 10_000, 10_001, "global-per-minute");
        assertInvalid(50, 10_000, 40, "must not exceed global-per-minute");
        assertInvalid(300, 10_000, 10_000, "must not exceed 1000000");
        new UsernameThrottleProperties(300, 3333, 300).validate();
        new UsernameThrottleProperties(1, 100, 1).validate();
    }

    @Test
    void theThrottleConstructorValidates() {
        assertThatThrownBy(() -> throttle(0, 100, 10)).isInstanceOf(IllegalStateException.class);
    }

    private static void assertInvalid(int perUser, int tracked, int global, String fragment) {
        assertThatThrownBy(() -> new UsernameThrottleProperties(perUser, tracked, global).validate())
                .isInstanceOf(IllegalStateException.class).hasMessageContaining(fragment);
    }
}
