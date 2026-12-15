package com.tripsync.snapshot;

import static com.tripsync.snapshot.SnapshotFixtures.draft;
import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.itinerary.PlaceSource;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.snapshot.LandmarkSnapshots.State;
import com.tripsync.snapshot.SnapshotFixtures.MemoryStore;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The reader of the active snapshot over an in-memory store: freshness, place guard, integrity and naming. */
class JdbcLandmarkSnapshotsTest {

    private static final Instant NOW = Instant.parse("2026-12-09T12:00:00Z");
    private static final String KEY = "cidade sintetica|pt";

    private final MemoryStore store = new MemoryStore();

    private JdbcLandmarkSnapshots reader() {
        return new JdbcLandmarkSnapshots(store, SnapshotProperties.defaults(), Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private void activate(Duration age) {
        store.activate(draft(KEY, 30, NOW.minus(age)));
    }

    private LandmarkSnapshots.Lookup find() {
        return reader().find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of());
    }

    @Test
    void noSnapshotIsMissing() {
        assertThat(find().state()).isEqualTo(State.MISSING);
        assertThat(find().usable()).isFalse();
    }

    @Test
    void theAgeDecidesFreshStaleOrExpired() {
        activate(Duration.ofDays(30));
        assertThat(find().state()).isEqualTo(State.FRESH);
        store.active.clear();
        activate(Duration.ofDays(31));
        assertThat(find().state()).isEqualTo(State.STALE);
        assertThat(find().places()).hasSize(30);
        store.active.clear();
        activate(Duration.ofDays(180));
        assertThat(find().state()).isEqualTo(State.STALE);
        store.active.clear();
        activate(Duration.ofDays(181));
        assertThat(find().state()).isEqualTo(State.EXPIRED);
        assertThat(find().places()).isEmpty();
    }

    @Test
    void aSnapshotFromTheFutureIsInvalid() {
        activate(Duration.ofDays(-3));

        assertThat(find().state()).isEqualTo(State.INVALID);
    }

    @Test
    void aSnapshotForAnotherPlaceWithTheSameNameIsNotUsed() {
        activate(Duration.ofDays(1));

        // The destination resolved to a centre about 300 km away: a different city with the same name.
        var lookup = reader().find(KEY, SnapshotFixtures.LAT + 2.7, SnapshotFixtures.LON, List.of());

        assertThat(lookup.state()).isEqualTo(State.MISMATCH);
        assertThat(lookup.places()).isEmpty();
    }

    @Test
    void aSnapshotWhoseRowsDoNotMatchItsChecksumOrCountIsInvalid() {
        activate(Duration.ofDays(1));
        SnapshotMeta meta = store.active.get(KEY);
        List<SnapshotPlace> tampered = new java.util.ArrayList<>(store.places.get(meta.id()));
        SnapshotPlace first = tampered.get(0);
        tampered.set(0, new SnapshotPlace(first.qid(), first.latitude(), first.longitude(), first.kind(),
                first.sitelinks() + 1, first.heritage(), first.unesco(), first.labels()));
        store.places.put(meta.id(), tampered);
        assertThat(find().state()).isEqualTo(State.INVALID);

        store.places.put(meta.id(), tampered.subList(1, tampered.size()));
        assertThat(find().state()).isEqualTo(State.INVALID);
    }

    @Test
    void aStoreThatFailsIsUnavailableNeverAnException() {
        store.failure = new IllegalStateException("jdbc:postgresql://secret password=hunter2");

        assertThat(find().state()).isEqualTo(State.UNAVAILABLE);
    }

    @Test
    void theNameFollowsTheReadersLanguageThenTheLocalOnesThenEnglishThenAnyLanguage() {
        SnapshotPlace place = new SnapshotPlace("Q1", 1, 1, SnapshotPlace.Kind.LANDMARK, 5, false, false,
                Map.of("de", "Turm", "en", "Tower", "pt", "Torre"));

        assertThat(JdbcLandmarkSnapshots.convert(place, JdbcLandmarkSnapshots.chain(List.of("de"), List.of("pt", "en"))).name())
                .isEqualTo("Turm");
        assertThat(JdbcLandmarkSnapshots.convert(place, JdbcLandmarkSnapshots.chain(List.of(), List.of("pt", "en"))).name())
                .isEqualTo("Torre");
        assertThat(JdbcLandmarkSnapshots.convert(place, JdbcLandmarkSnapshots.chain(List.of("fr"), List.of("en"))).name())
                .isEqualTo("Tower");
        SnapshotPlace onlyOther = new SnapshotPlace("Q2", 1, 1, SnapshotPlace.Kind.LANDMARK, 5, false, false, Map.of("ja", "塔"));
        assertThat(JdbcLandmarkSnapshots.convert(onlyOther, JdbcLandmarkSnapshots.chain(List.of(), List.of("en"))).name())
                .isEqualTo("塔");
    }

    @Test
    void aReadersLanguageThatIsNotAPlainTagIsIgnored() {
        assertThat(JdbcLandmarkSnapshots.chain(List.of("en\") }", "PT", "fr"), List.of("pt"))).containsExactly("fr", "pt", "en", "mul");
    }

    @Test
    void aSnapshotPlaceBecomesAWikidataCandidateWithItsQidCreditAndDocumentationBreadthOnly() {
        SnapshotPlace place = new SnapshotPlace("Q243", 48.85, 2.29, SnapshotPlace.Kind.LANDMARK, 321, true, true,
                Map.of("en", "Synthetic Tower"));

        FoundPlace found = JdbcLandmarkSnapshots.convert(place, List.of("en"));

        assertThat(found.source()).isEqualTo(PlaceSource.WIKIDATA);
        assertThat(found.placeId()).isEqualTo("Q243");
        assertThat(found.wikidataId()).isEqualTo("Q243");
        assertThat(found.attribution()).isEqualTo("Wikidata (CC0 1.0)");
        assertThat(found.categories()).containsExactly("tourism.sights", "heritage.unesco");
        assertThat(found.sitelinks()).isEqualTo(321);
        assertThat(found.heritage()).isTrue();
        assertThat(found.labels()).containsEntry("en", "Synthetic Tower");
        assertThat(JdbcLandmarkSnapshots.convert(new SnapshotPlace("Q5", 1, 1, SnapshotPlace.Kind.MUSEUM, 0, false, false,
                Map.of("en", "A museum")), List.of("en")).categories()).containsExactly("entertainment.museum");
    }

    @Test
    void aPlaceWhoseOnlyLabelIsUnusableAfterCleaningIsLeftOut() {
        SnapshotPlace place = new SnapshotPlace("Q9", 1, 1, SnapshotPlace.Kind.LANDMARK, 0, false, false,
                Map.of("en", "​‮"));

        assertThat(JdbcLandmarkSnapshots.convert(place, List.of("en"))).isNull();
    }

    @Test
    void theVerifiedPlacesAreReadOncePerTenMinutesAndTheMetadataEveryTime() {
        activate(Duration.ofDays(1));
        JdbcLandmarkSnapshots one = reader();

        one.find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of());
        one.find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of());
        assertThat(store.placeReads).isEqualTo(1);

        var later = new JdbcLandmarkSnapshots(store, SnapshotProperties.defaults(), Clock.fixed(NOW.plus(Duration.ofMinutes(11)),
                ZoneOffset.UTC));
        later.find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of());
        assertThat(store.placeReads).isEqualTo(2);
    }

    @Test
    void aNewActivationIsSeenAtOnceDespiteTheCache() {
        activate(Duration.ofDays(2));
        JdbcLandmarkSnapshots one = reader();
        assertThat(one.find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of()).places()).hasSize(30);

        store.activate(draft(KEY, 35, NOW.minus(Duration.ofDays(1))));

        assertThat(one.find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of()).places()).hasSize(35);
    }

    @Test
    void aSnapshotThatFailsItsChecksumIsNeverCached() {
        activate(Duration.ofDays(1));
        SnapshotMeta meta = store.active.get(KEY);
        store.places.put(meta.id(), store.places.get(meta.id()).subList(1, 30));
        JdbcLandmarkSnapshots one = reader();

        assertThat(one.find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of()).state()).isEqualTo(State.INVALID);
        assertThat(one.find(KEY, SnapshotFixtures.LAT, SnapshotFixtures.LON, List.of()).state()).isEqualTo(State.INVALID);
        assertThat(store.placeReads).isEqualTo(2);
    }
}
