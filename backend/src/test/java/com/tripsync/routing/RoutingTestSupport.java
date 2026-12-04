package com.tripsync.routing;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;

/** Fixtures of the routing tests: synthetic answers in the provider's shape, no real key and no real provider. */
final class RoutingTestSupport {

    static final String FAKE_KEY = "fake-test-key-0123456789";

    private RoutingTestSupport() {
    }

    static RoutingProperties properties() {
        return limits(null, null, null, null);
    }

    static RoutingProperties limits(Integer requestsPerMinute, Integer userMinute, Integer userDay, Integer budget) {
        return new RoutingProperties(FAKE_KEY, null, null, null, null, requestsPerMinute, userMinute, userDay, budget,
                null, null, null, null, null, null, null, null);
    }

    static Route route(long meters, long seconds) {
        return new Route(meters, seconds, List.of(List.of(-9.1, 38.7), List.of(-9.2, 38.8)));
    }

    static byte[] answer(String distance, String time, String geometry) {
        return ("{\"type\":\"FeatureCollection\",\"properties\":{\"mode\":\"walk\"},\"features\":[{\"type\":\"Feature\","
                + "\"properties\":{\"mode\":\"walk\",\"units\":\"metric\",\"distance_units\":\"meters\",\"distance\":"
                + distance + ",\"time\":" + time + ",\"legs\":[]},\"geometry\":" + geometry + "}]}")
                .getBytes(StandardCharsets.UTF_8);
    }

    static byte[] answer() {
        return answer("1670", "1773.572",
                "{\"type\":\"MultiLineString\",\"coordinates\":[[[-9.136546,38.707748],[-9.1334761,38.713909]]]}");
    }

    static final class MutableClock extends Clock {

        private volatile Instant now = Instant.parse("2027-05-01T23:59:00Z");

        void advance(Duration d) {
            now = now.plus(d);
        }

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
            return now;
        }
    }
}
