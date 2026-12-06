package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.web.ErrorResponseException;

class DayOrderThrottleTest {

    private final AtomicLong now = new AtomicLong(1_000_000);
    private final Clock clock = new Clock() {
        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(now.get());
        }
    };
    private final UUID user = UUID.randomUUID();

    private DayOrderThrottle throttle(int perUser, int concurrent) {
        return new DayOrderThrottle(new DayOrderProperties(perUser, concurrent, 100), clock);
    }

    private static String retryAfter(DayOrderThrottle throttle, UUID who) {
        try {
            throttle.enter(who).close();
            return null;
        } catch (ErrorResponseException e) {
            assertThat(e.getStatusCode().value()).isEqualTo(429);
            assertThat(e.getBody().getProperties()).containsEntry("code", "day_order_throttled");
            return e.getHeaders().getFirst("Retry-After");
        }
    }

    @Test
    void aUserHasASlidingMinuteAndRefusalsConsumeNothing() {
        DayOrderThrottle throttle = throttle(2, 1);
        throttle.enter(user).close();
        now.addAndGet(10_000);
        throttle.enter(user).close();

        assertThat(retryAfter(throttle, user)).isEqualTo("50");
        assertThat(retryAfter(throttle, UUID.randomUUID())).isNull();
        now.addAndGet(49_001);
        assertThat(retryAfter(throttle, user)).isEqualTo("1");
        now.addAndGet(999);
        assertThat(retryAfter(throttle, user)).isNull(); // the first left the window; the refusals were not counted
        assertThat(retryAfter(throttle, user)).isEqualTo("10");
        assertThat(throttle.free()).isEqualTo(1);
    }

    @Test
    void aClockSetBackDoesNotLengthenTheWait() {
        DayOrderThrottle throttle = throttle(1, 1);
        throttle.enter(user).close();
        now.addAndGet(-3_600_000);

        assertThat(retryAfter(throttle, user)).isNull();
    }

    @Test
    void whenEveryPlaceIsTakenNobodyEntersAndNothingIsCounted() {
        DayOrderThrottle throttle = throttle(1, 1);
        UUID other = UUID.randomUUID();
        try (DayOrderThrottle.Permit held = throttle.enter(other)) {
            assertThat(retryAfter(throttle, user)).isEqualTo("1");
            assertThat(throttle.free()).isZero();
        }
        assertThat(retryAfter(throttle, user)).isNull();
    }

    @Test
    void aPlaceIsGivenBackWhateverHappensInside() {
        DayOrderThrottle throttle = throttle(5, 1);

        assertThatThrownBy(() -> {
            try (DayOrderThrottle.Permit permit = throttle.enter(user)) {
                throw new IllegalStateException("boom");
            }
        }).isInstanceOf(IllegalStateException.class);

        assertThat(throttle.free()).isEqualTo(1);
    }

    @Test
    void onlySoManyUsersAreRemembered() {
        DayOrderThrottle throttle = throttle(1, 1);
        throttle.enter(user).close();
        for (int i = 0; i < 100; i++) {
            throttle.enter(UUID.randomUUID()).close();
        }

        assertThat(retryAfter(throttle, user)).isNull(); // forgotten, so a fresh minute
    }

    @Test
    void theDefaultsAreValid() {
        DayOrderProperties defaults = new DayOrderProperties(null, null, null);

        defaults.validate();
        assertThat(defaults).isEqualTo(new DayOrderProperties(30, 4, 10_000));
    }

    @ParameterizedTest
    @CsvSource({"0,4,10000", "301,4,1000", "30,0,10000", "30,101,10000", "30,4,99", "30,4,100001", "300,4,10000"})
    void limitsOutOfRangeStopTheStart(int perUser, int concurrent, int tracked) {
        assertThatThrownBy(() -> new DayOrderThrottle(new DayOrderProperties(perUser, concurrent, tracked), clock))
                .isInstanceOf(IllegalStateException.class);
    }
}
