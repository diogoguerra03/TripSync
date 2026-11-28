package com.tripsync.cover;

import com.tripsync.trip.TripCover;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

/** Fixtures of the cover tests, in the shape of the provider's documentation. No real key, no real provider. */
final class CoverTestSupport {

    static final String FAKE_KEY = "fake-unsplash-key-0123456789";

    private CoverTestSupport() {
    }

    static UnsplashProperties properties() {
        return new UnsplashProperties(FAKE_KEY, null, null, null, null, null, null, null, null);
    }

    static UnsplashProperties limits(int global, int ceiling, int userHour, int userMinute, int concurrent) {
        return new UnsplashProperties(FAKE_KEY, null, null, null, global, ceiling, userHour, userMinute, concurrent);
    }

    static String photoJson(String id) {
        return """
                {"id":"%1$s","alt_description":"a tram on a street",
                 "urls":{"raw":"https://images.unsplash.com/photo-%1$s?ixid=abc123","regular":"https://example.test/x"},
                 "links":{"html":"https://unsplash.com/photos/%1$s",
                          "download":"https://unsplash.com/photos/%1$s/download",
                          "download_location":"https://api.unsplash.com/photos/%1$s/download?ixid=abc123"},
                 "user":{"name":"Ana Silva","links":{"html":"https://unsplash.com/@anasilva"}}}
                """.formatted(id);
    }

    static TripCover cover(String id) {
        return new TripCover(TripCover.UNSPLASH, id, "https://images.unsplash.com/photo-" + id + "?ixid=abc123",
                "Ana Silva", "https://unsplash.com/@anasilva", "https://unsplash.com/photos/" + id, "a tram");
    }

    static CoverProvider.SelectedPhoto selected(String id) {
        return new CoverProvider.SelectedPhoto(cover(id),
                URI.create("https://api.unsplash.com/photos/" + id + "/download?ixid=abc123"));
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
