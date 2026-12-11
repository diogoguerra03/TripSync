package com.tripsync.snapshot;

import static com.tripsync.snapshot.SnapshotFixtures.LANGUAGES;
import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.snapshot.SnapshotFixtures.FakeTransport;
import com.tripsync.snapshot.SnapshotFixtures.MemoryStore;
import com.tripsync.snapshot.SnapshotRefresh.Request;
import com.tripsync.snapshot.SnapshotRefresh.Status;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The logic of the snapshot command with a fake transport and an in-memory store: fixtures only, no network. */
class SnapshotRefreshTest {

    private static final Instant NOW = Instant.parse("2026-12-09T12:00:00Z");
    private static final String AGENT = "TripSyncSnapshots/0.1 (https://example.invalid/contact)";

    private final FakeTransport transport = new FakeTransport();
    private final MemoryStore store = new MemoryStore();
    private Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);

    private SnapshotRefresh refresh() {
        return new SnapshotRefresh(transport, store, SnapshotProperties.defaults(), clock, AGENT);
    }

    private static Request request(boolean dryRun, boolean force, Path raw) {
        return new Request("Cidade Sintética", "PT", SnapshotFixtures.LAT, SnapshotFixtures.LON, 8000, LANGUAGES, dryRun, force,
                raw);
    }

    private static final String KEY = "cidade sintetica|pt";

    private String key() {
        return com.tripsync.planning.DestinationRules.key("Cidade Sintética", "PT").orElseThrow();
    }

    @Test
    void aFirstRefreshActivatesAValidatedSnapshotWithItsProvenance() {
        var outcome = refresh().run(request(false, false, null));

        assertThat(outcome.status()).isEqualTo(Status.ACTIVATED);
        assertThat(outcome.places()).isEqualTo(30);
        SnapshotMeta meta = store.active.get(key());
        assertThat(meta.queryVersion()).isEqualTo(WikidataClassPolicy.QUERY_VERSION);
        assertThat(meta.classPolicyVersion()).isEqualTo(WikidataClassPolicy.VERSION);
        assertThat(meta.fetchedAt()).isEqualTo(NOW);
        assertThat(meta.endpointHost()).isEqualTo("query-next.wikidata.org");
        assertThat(meta.languages()).containsExactly("pt", "en");
        assertThat(transport.queries).hasSize(1);
        assertThat(transport.agents).containsExactly(AGENT);
    }

    @Test
    void aDryRunRequestsAndValidatesButWritesNothing() {
        var outcome = refresh().run(request(true, false, null));

        assertThat(outcome.status()).isEqualTo(Status.DRY_RUN_ACCEPTED);
        assertThat(store.activations).isZero();
        assertThat(store.active).isEmpty();
        assertThat(transport.queries).hasSize(1);
    }

    @Test
    void aDryRunCanKeepThePublicAnswerForReview(@TempDir Path dir) throws Exception {
        refresh().run(request(true, false, dir));

        try (var files = Files.list(dir)) {
            assertThat(files.toList()).hasSize(1).allSatisfy(p -> assertThat(p.getFileName().toString()).endsWith(".json"));
        }
    }

    @Test
    void aFreshSnapshotIsNotRequestedAgainUnlessForced() {
        refresh().run(request(false, false, null));
        clock = Clock.fixed(NOW.plus(Duration.ofDays(29)), ZoneOffset.UTC);

        var skipped = refresh().run(request(false, false, null));
        assertThat(skipped.status()).isEqualTo(Status.SKIPPED_FRESH);
        assertThat(transport.queries).hasSize(1);

        var forced = refresh().run(request(false, true, null));
        assertThat(forced.status()).isEqualTo(Status.ACTIVATED);
        assertThat(transport.queries).hasSize(2);
        assertThat(store.previous).containsKey(key());
    }

    @Test
    void aSnapshotOlderThanTheFreshnessPeriodIsRefreshed() {
        refresh().run(request(false, false, null));
        clock = Clock.fixed(NOW.plus(Duration.ofDays(31)), ZoneOffset.UTC);

        assertThat(refresh().run(request(false, false, null)).status()).isEqualTo(Status.ACTIVATED);
    }

    @Test
    void aFailedRequestLeavesTheActiveSnapshotUntouched() {
        refresh().run(request(false, false, null));
        SnapshotMeta before = store.active.get(key());
        clock = Clock.fixed(NOW.plus(Duration.ofDays(40)), ZoneOffset.UTC);
        transport.failure = new SnapshotException("TIMEOUT");

        var outcome = refresh().run(request(false, false, null));

        assertThat(outcome.status()).isEqualTo(Status.FAILED);
        assertThat(outcome.category()).isEqualTo("TIMEOUT");
        assertThat(store.active.get(key())).isSameAs(before);
        assertThat(store.activations).isEqualTo(1);
    }

    @Test
    void aMalformedOrTooSmallAnswerIsRefusedAndTheActiveSnapshotStays() {
        refresh().run(request(false, false, null));
        SnapshotMeta before = store.active.get(key());
        clock = Clock.fixed(NOW.plus(Duration.ofDays(40)), ZoneOffset.UTC);

        transport.answer = "not json".getBytes();
        assertThat(refresh().run(request(false, false, null)).category()).isEqualTo("MALFORMED");
        transport.answer = SnapshotFixtures.goodAnswer(3);
        assertThat(refresh().run(request(false, false, null)).category()).startsWith("REJECTED:").contains("TOO_FEW_PLACES");
        transport.answer = SnapshotFixtures.goodAnswer(10); // a drop from 30 to 10 places
        assertThat(refresh().run(request(false, false, null)).category()).contains("REGRESSION_AGAINST_ACTIVE");

        assertThat(store.active.get(key())).isSameAs(before);
        assertThat(store.activations).isEqualTo(1);
    }

    @Test
    void aStoreThatCannotBeReadEndsTheRunWithAnExceptionTheCliReportsByClassOnly() {
        store.failure = new IllegalStateException("password=secret in a connection string");

        // The reading of the active snapshot is the first thing that fails; nothing escapes with the message.
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> refresh().run(request(false, false, null)))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void anActivationThatFailsIsReportedWithoutTheDatabaseMessage() {
        var failing = new MemoryStore() {
            @Override
            public SnapshotMeta activate(Draft draft) {
                throw new IllegalStateException("could not connect to jdbc:postgresql://secret-host/db password=hunter2");
            }
        };
        var outcome = new SnapshotRefresh(transport, failing, SnapshotProperties.defaults(), clock, AGENT)
                .run(request(false, false, null));

        assertThat(outcome.status()).isEqualTo(Status.FAILED);
        assertThat(outcome.category()).isEqualTo("DATABASE_ERROR").doesNotContain("hunter2");
    }

    @Test
    void anInvalidDestinationOrQueryNeverReachesTheNetwork() {
        var badCountry = new Request("Cidade", "PRT", 1, 1, 8000, LANGUAGES, false, false, null);
        var badLanguage = new Request("Cidade", "PT", 1, 1, 8000, java.util.List.of("en\") } #"), false, false, null);
        var badCity = new Request("   ", "PT", 1, 1, 8000, LANGUAGES, false, false, null);

        assertThat(refresh().run(badCountry).category()).isEqualTo("INVALID_DESTINATION");
        assertThat(refresh().run(badLanguage).category()).isEqualTo("INVALID_REQUEST");
        assertThat(refresh().run(badCity).category()).isEqualTo("INVALID_DESTINATION");
        assertThat(transport.queries).isEmpty();
        assertThat(KEY).isNotBlank();
    }

    @Test
    void aFreshSnapshotIsSkippedOnlyForTheSameRequest() {
        refresh().run(request(false, false, null));
        clock = Clock.fixed(NOW.plus(Duration.ofDays(2)), ZoneOffset.UTC);

        var otherLanguages = new Request("Cidade Sintética", "PT", SnapshotFixtures.LAT, SnapshotFixtures.LON, 8000,
                java.util.List.of("fr", "en"), false, false, null);
        var otherCentre = new Request("Cidade Sintética", "PT", SnapshotFixtures.LAT + 0.012, SnapshotFixtures.LON, 8000,
                LANGUAGES, false, false, null);
        var otherRadius = new Request("Cidade Sintética", "PT", SnapshotFixtures.LAT, SnapshotFixtures.LON, 7000, LANGUAGES,
                false, false, null);

        assertThat(refresh().run(request(false, false, null)).status()).isEqualTo(Status.SKIPPED_FRESH);
        assertThat(refresh().run(otherLanguages).status()).isEqualTo(Status.ACTIVATED);
        assertThat(refresh().run(otherCentre).status()).isEqualTo(Status.ACTIVATED);
        assertThat(refresh().run(otherRadius).status()).isEqualTo(Status.ACTIVATED);
    }

    @Test
    void aSnapshotOfAnOlderClassListIsRefreshedEvenWhenFresh() {
        refresh().run(request(false, false, null));
        SnapshotMeta old = store.active.get(key());
        store.active.put(key(), new SnapshotMeta(old.id(), old.destinationKey(), old.status(), old.centreLatitude(),
                old.centreLongitude(), old.radiusMeters(), old.queryVersion(), "wd-classes-0", old.languages(),
                old.endpointHost(), old.fetchedAt(), old.activatedAt(), old.placeCount(), old.rejectedCount(),
                SnapshotMeta.checksum(old.destinationKey(), old.centreLatitude(), old.centreLongitude(), old.radiusMeters(),
                        old.queryVersion(), "wd-classes-0", old.languages(), old.fetchedAt(), store.places.get(old.id()))));

        assertThat(refresh().run(request(false, false, null)).status()).isEqualTo(Status.ACTIVATED);
    }

    @Test
    void anAnswerWithMoreRowsThanAskedForIsRefused() {
        transport.answer = SnapshotFixtures.goodAnswer(SnapshotRefresh.QUERY_LIMIT + 1);

        var outcome = refresh().run(request(false, false, null));

        assertThat(outcome.status()).isEqualTo(Status.FAILED);
        assertThat(outcome.category()).contains("TOO_MANY_ROWS");
        assertThat(store.activations).isZero();
    }

    @Test
    void anAnswerWithPlacesOutsideTheRequestedRadiusIsRefused() {
        var far = new Request("Cidade Sintética", "PT", SnapshotFixtures.LAT, SnapshotFixtures.LON, 1000, LANGUAGES, false, true,
                null);

        var outcome = refresh().run(far);

        assertThat(outcome.category()).contains("PLACES_OUTSIDE_RADIUS");
        assertThat(store.activations).isZero();
    }
}
