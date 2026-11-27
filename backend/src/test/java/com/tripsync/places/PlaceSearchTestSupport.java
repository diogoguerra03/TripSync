package com.tripsync.places;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

/** Fixtures of the place search tests. None of them contains a real key or talks to a real provider. */
final class PlaceSearchTestSupport {

    static final String FAKE_KEY = "fake-test-key-0123456789";

    private PlaceSearchTestSupport() {
    }

    /** The production defaults with a fake key. */
    static PlaceSearchProperties properties() {
        return new PlaceSearchProperties(FAKE_KEY, null, null, null, null, null, null, null, null);
    }

    static PlaceSearchProperties limits(int userMinute, int userDay, int second, int concurrent, int budget) {
        return new PlaceSearchProperties(FAKE_KEY, null, null, null, userMinute, userDay, second, concurrent, budget);
    }

    /**
     * Values recorded by the Phase 6.1B spike (names, coordinates, ids, data sources) in the response shape of the
     * provider's documentation; category, city and country were not recorded and follow that documentation.
     */
    static byte[] fixture() {
        try (InputStream in = PlaceSearchTestSupport.class.getResourceAsStream("/places/autocomplete.json")) {
            return in.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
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
