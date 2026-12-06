package com.tripsync.routing;

import static com.tripsync.routing.RoutingTestSupport.limits;
import static com.tripsync.routing.RoutingTestSupport.route;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.routing.RoutingTestSupport.MutableClock;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** The credit throttle, the cache, the shared gate and the budgets' validation. */
class RoutingLimitsTest {

    private final MutableClock clock = new MutableClock();
    private final UUID ana = UUID.randomUUID();
    private final UUID rui = UUID.randomUUID();

    @Test
    void aRouteCostsOneCreditAndOneMoreForEachFurther500Kilometres() {
        assertThat(RoutingThrottle.creditsFor(0)).isEqualTo(1);
        assertThat(RoutingThrottle.creditsFor(500_000)).isEqualTo(1);
        assertThat(RoutingThrottle.creditsFor(500_001)).isEqualTo(2);
        assertThat(RoutingThrottle.creditsFor(999_999)).isEqualTo(2);
        assertThat(RoutingThrottle.creditsFor(1_500_000)).isEqualTo(4);
    }

    @Test
    void userAndDailyLimitsCountCreditsOverSlidingWindows() {
        RoutingThrottle throttle = new RoutingThrottle(limits(null, 3, 5, 8), clock);

        assertThat(throttle.charge(ana, 2).charge()).isNotNull();
        assertThat(throttle.charge(ana, 2).refusal()).isEqualTo(new RoutingThrottle.Refusal(false, 60));
        assertThat(throttle.charge(ana, 1).charge()).isNotNull();
        clock.advance(Duration.ofMinutes(1));
        assertThat(throttle.charge(ana, 2).charge()).isNotNull();
        clock.advance(Duration.ofMinutes(1));
        assertThat(throttle.charge(ana, 1).refusal().everyone()).isFalse(); // 5 of 5 today
        assertThat(throttle.charge(rui, 3).charge()).isNotNull();           // 8 of 8 in all
        assertThat(throttle.charge(UUID.randomUUID(), 1).refusal().everyone()).isTrue();
        clock.advance(Duration.ofDays(1));
        assertThat(throttle.charge(ana, 3).charge()).isNotNull();
    }

    @Test
    void settlingCountsTheRealCostAndARefundGivesBack() {
        RoutingThrottle throttle = new RoutingThrottle(limits(null, null, null, 10), clock);

        RoutingThrottle.Charge first = throttle.charge(ana, 1).charge();
        throttle.settle(first, 4);
        RoutingThrottle.Charge second = throttle.charge(ana, 6).charge();
        assertThat(throttle.spentToday()).isEqualTo(10);
        throttle.refund(second);
        assertThat(throttle.spentToday()).isEqualTo(4);
        throttle.refund(second);
        assertThat(throttle.spentToday()).isEqualTo(4);
    }

    @Test
    void requestsAreLimitedPerUserPerMinute() {
        RoutingThrottle throttle = new RoutingThrottle(limits(2, null, null, null), clock);

        assertThat(throttle.admitRequest(ana)).isZero();
        assertThat(throttle.admitRequest(ana)).isZero();
        assertThat(throttle.admitRequest(ana)).isEqualTo(60);
        assertThat(throttle.admitRequest(rui)).isZero();
        clock.advance(Duration.ofSeconds(60));
        assertThat(throttle.admitRequest(ana)).isZero();
    }

    private static RoutingProperties cacheOf(int entries, int points, Duration ttl) {
        return new RoutingProperties("k", null, null, null, null, null, null, null, null, null, null, null, ttl,
                entries, points, null, null);
    }

    private static RouteCache.Key key(int n) {
        return new RouteCache.Key(RoutingMode.WALK, new Point(n, 0), new Point(0, n));
    }

    @Test
    void theCacheExpiresAndKeepsNoRouteAnswers() {
        RouteCache cache = new RouteCache(cacheOf(10, 1000, Duration.ofHours(1)), clock);

        cache.put(key(1), Optional.of(route(1, 1)));
        cache.put(key(2), Optional.empty());
        assertThat(cache.get(key(1))).contains(route(1, 1));
        assertThat(cache.get(key(2))).isEmpty();
        assertThat(cache.get(key(3))).isNull();
        assertThat(cache.get(new RouteCache.Key(RoutingMode.DRIVE, new Point(1, 0), new Point(0, 1)))).isNull();
        assertThat(cache.get(new RouteCache.Key(RoutingMode.WALK, new Point(0, 1), new Point(1, 0)))).isNull();
        clock.advance(Duration.ofHours(1));
        assertThat(cache.get(key(1))).isNull();
        assertThat(cache.points()).isZero();
    }

    @Test
    void theCacheDropsTheLeastRecentlyUsedBeyondEitherBound() {
        RouteCache byEntries = new RouteCache(cacheOf(2, 1000, Duration.ofHours(1)), clock);
        byEntries.put(key(1), Optional.of(route(1, 1)));
        byEntries.put(key(2), Optional.of(route(2, 2)));
        byEntries.get(key(1));
        byEntries.put(key(3), Optional.of(route(3, 3)));
        assertThat(byEntries.get(key(2))).isNull();
        assertThat(byEntries.get(key(1))).isPresent();
        assertThat(byEntries.points()).isEqualTo(4);

        RouteCache byPoints = new RouteCache(cacheOf(100, 500, Duration.ofHours(1)), clock);
        Route big = new Route(1, 1, java.util.Collections.nCopies(300, List.of(1.0, 2.0)));
        byPoints.put(key(1), Optional.of(big));
        byPoints.put(key(1), Optional.of(big)); // replaced, not counted twice
        assertThat(byPoints.points()).isEqualTo(300);
        byPoints.put(key(2), Optional.of(big));
        assertThat(byPoints.size()).isEqualTo(1);
        assertThat(byPoints.get(key(2))).isPresent();
    }

    @Test
    void whatHasExpiredIsRemovedAtTheNextWrite() {
        RouteCache cache = new RouteCache(cacheOf(10, 1000, Duration.ofHours(1)), clock);
        cache.put(key(1), Optional.of(route(1, 1)));
        clock.advance(Duration.ofHours(1));

        cache.put(key(2), Optional.of(route(2, 2)));

        assertThat(cache.size()).isEqualTo(1);
        assertThat(cache.points()).isEqualTo(2);
    }

    @Test
    void theGateIsSharedAndAHeadroomLeavesRoomForOthers() {
        GeoapifyGate gate = new GeoapifyGate(clock, 4, 4);

        for (int i = 0; i < 3; i++) {
            gate.tryAcquire(1).close();
        }
        assertThat(gate.tryAcquire(1)).isNull();
        GeoapifyGate.Slot search = gate.tryAcquire(0);
        assertThat(search).isNotNull();
        assertThat(gate.tryAcquire(0)).isNull();
        search.close();
        search.close();
        assertThat(gate.inFlight()).isZero();

        clock.advance(Duration.ofSeconds(1));
        GeoapifyGate.Slot a = gate.tryAcquire(1);
        gate.tryAcquire(1);
        gate.tryAcquire(1);
        clock.advance(Duration.ofSeconds(1));
        assertThat(gate.tryAcquire(1)).isNull(); // three in flight
        a.close();
        assertThat(gate.tryAcquire(1)).isNotNull();
    }

    @Test
    void theDefaultsFitThePlanAndBudgetsBeyondItAreRefused() {
        RoutingProperties defaults = RoutingTestSupport.properties();
        defaults.validate(1300, 300);
        defaults.validate(1300); // planning not counted: the older form
        assertThat(defaults.dailyBudget()).isEqualTo(1100);
        assertThat(defaults.reserveCredits()).isEqualTo(300);
        assertThat(defaults.toString()).doesNotContain(RoutingTestSupport.FAKE_KEY);
        assertThatThrownBy(() -> defaults.validate(1301, 300)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> defaults.validate(1300, 301)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> cacheOf(10, 1000, Duration.ofHours(25)).validate(1300, 300))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("cache-ttl");
        assertThatThrownBy(() -> cacheOf(10, 499, Duration.ofHours(1)).validate(1300, 300))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("cache-max-points");
    }
}
