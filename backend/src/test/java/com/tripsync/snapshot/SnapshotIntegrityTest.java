package com.tripsync.snapshot;

import static com.tripsync.snapshot.SnapshotFixtures.LANGUAGES;
import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.snapshot.SnapshotFixtures.FakeTransport;
import com.tripsync.snapshot.SnapshotFixtures.MemoryStore;
import com.tripsync.snapshot.SnapshotRefresh.Request;
import com.tripsync.snapshot.SnapshotRefresh.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/** Secondary classification, default-language labels and snapshot integrity (Phase 12.3C.1H): fixtures only. */
class SnapshotIntegrityTest {

    private static final Instant NOW = Instant.parse("2026-12-09T12:00:00Z");
    private static final String KEY = "cidade sintetica|pt";

    private final FakeTransport transport = new FakeTransport();
    private final MemoryStore store = new MemoryStore();

    private SnapshotRefresh refresh() {
        return new SnapshotRefresh(transport, store, SnapshotProperties.defaults(), Clock.fixed(NOW, ZoneOffset.UTC),
                "TripSyncSnapshots/0.1 (https://example.invalid/contact)");
    }

    private static Request request(double latitude, boolean replace) {
        return new Request("Cidade Sintética", "PT", latitude, SnapshotFixtures.LON, 50_000, LANGUAGES, false, false, null,
                replace);
    }

    private static ObjectNode flagged(int n, boolean museum, boolean landmarkClass) {
        ObjectNode row = SnapshotFixtures.row("http://www.wikidata.org/entity/Q" + n, SnapshotFixtures.point(n), 5, museum,
                false, false, "Nome " + n, "Name " + n);
        row.putObject("landmarkClass").put("value", String.valueOf(landmarkClass));
        return row;
    }

    @Test
    void onlyAMuseumWithALandmarkClassGetsTheSecondClassification() {
        var places = WikidataSnapshotParser.parse(SnapshotFixtures.answer(List.of(flagged(1, true, true),
                flagged(2, true, false), flagged(3, false, true))), LANGUAGES).places();

        assertThat(places).extracting(SnapshotPlace::alsoLandmark).containsExactly(true, false, false);
        assertThat(JdbcLandmarkSnapshots.convert(places.get(0), LANGUAGES).categories())
                .containsExactly("entertainment.museum", "tourism.sights");
        assertThat(JdbcLandmarkSnapshots.convert(places.get(1), LANGUAGES).categories())
                .containsExactly("entertainment.museum");
    }

    @Test
    void theQueryAsksForTheLandmarkClassesWithoutMuseumsOrTheCatchAll() {
        String query = WikidataClassPolicy.query(1, 2, 8000, LANGUAGES, 500);

        assertThat(WikidataClassPolicy.LANDMARK_CLASSES).extracting(WikidataClassPolicy.Class::qid)
                .doesNotContain("Q33506", "Q570116").contains("Q23413", "Q16560")
                .hasSize(WikidataClassPolicy.INCLUDED.size() - 2);
        assertThat(query).contains("?landmarkClass").contains("LANG(?lmul) = \"mul\"");
    }

    @Test
    void aPlaceNamedOnlyInTheDefaultLanguageIsKept() {
        ObjectNode row = SnapshotFixtures.row("http://www.wikidata.org/entity/Q5", SnapshotFixtures.point(1), 5, false,
                false, false, (String) null, (String) null);
        row.putObject("lmul").put("value", "Nome Universal");

        var place = WikidataSnapshotParser.parse(SnapshotFixtures.answer(List.of(row)), LANGUAGES).places().get(0);

        assertThat(place.labels()).containsExactly(Map.entry("mul", "Nome Universal"));
        assertThat(JdbcLandmarkSnapshots.convert(place, JdbcLandmarkSnapshots.chain(List.of(), LANGUAGES)).name())
                .isEqualTo("Nome Universal");
        assertThat(JdbcLandmarkSnapshots.chain(List.of("fr"), LANGUAGES)).containsExactly("fr", "pt", "en", "mul");
    }

    @Test
    void theChecksumCoversTheMetadataAndTheSecondClassification() {
        refresh().run(request(SnapshotFixtures.LAT, false));
        SnapshotMeta meta = store.active.get(KEY);
        List<SnapshotPlace> rows = store.places.get(meta.id());
        assertThat(meta.matches(rows)).isTrue();

        for (SnapshotMeta changed : List.of(
                copy(meta, meta.centreLatitude() + 0.001, meta.languages(), meta.fetchedAt()),
                copy(meta, meta.centreLatitude(), List.of("en"), meta.fetchedAt()),
                copy(meta, meta.centreLatitude(), meta.languages(), meta.fetchedAt().plusSeconds(86_400)))) {
            assertThat(changed.matches(rows)).isFalse();
        }
        List<SnapshotPlace> museum = new ArrayList<>(rows);
        int at = 0;
        while (museum.get(at).kind() != SnapshotPlace.Kind.MUSEUM) {
            at++;
        }
        SnapshotPlace p = museum.get(at);
        museum.set(at, new SnapshotPlace(p.qid(), p.latitude(), p.longitude(), p.kind(), p.sitelinks(), p.heritage(),
                p.unesco(), p.labels(), true));
        assertThat(meta.matches(museum)).isFalse();
    }

    private static SnapshotMeta copy(SnapshotMeta m, double latitude, List<String> languages, Instant fetchedAt) {
        return new SnapshotMeta(m.id(), m.destinationKey(), m.status(), latitude, m.centreLongitude(), m.radiusMeters(),
                m.queryVersion(), m.classPolicyVersion(), languages, m.endpointHost(), fetchedAt, m.activatedAt(),
                m.placeCount(), m.rejectedCount(), m.checksum());
    }

    @Test
    void aDamagedSnapshotIsFetchedAgainHoweverRecent() {
        refresh().run(request(SnapshotFixtures.LAT, false));
        var id = store.active.get(KEY).id();
        store.places.put(id, store.places.get(id).subList(1, 30));

        assertThat(refresh().run(request(SnapshotFixtures.LAT, false)).status()).isEqualTo(Status.ACTIVATED);
        assertThat(transport.queries).hasSize(2);
    }

    @Test
    void aSnapshotOfAnotherLocationWithTheSameNameStopsBeforeAnyRequest() {
        refresh().run(request(SnapshotFixtures.LAT, false));

        var outcome = refresh().run(request(SnapshotFixtures.LAT + 0.2, false));

        assertThat(outcome.status()).isEqualTo(Status.FAILED);
        assertThat(outcome.category()).isEqualTo("OTHER_LOCATION_SAME_NAME");
        assertThat(transport.queries).hasSize(1);
        assertThat(refresh().run(request(SnapshotFixtures.LAT + 0.2, true)).status()).isEqualTo(Status.ACTIVATED);
    }

    @Test
    void damageDoesNotUnlockTheSnapshotOfAnotherLocationOrFreezeAReplacement() {
        refresh().run(request(SnapshotFixtures.LAT, false));
        transport.answer = SnapshotFixtures.goodAnswer(12);
        var id = store.active.get(KEY).id();
        store.places.put(id, store.places.get(id).subList(1, 30));

        assertThat(refresh().run(request(SnapshotFixtures.LAT + 0.2, false)).category())
                .isEqualTo("OTHER_LOCATION_SAME_NAME");
        // Damaged with no intact copy of this place: its recorded size does not refuse a smaller good answer.
        assertThat(refresh().run(request(SnapshotFixtures.LAT, false)).status()).isEqualTo(Status.ACTIVATED);
    }

    @Test
    void savedAnswersOfCitiesInOtherScriptsNeverShareAFile() {
        assertThat(SnapshotRefresh.rawFileName("sao paulo|br")).isEqualTo("sao-paulo-br.json");
        String tokyo = SnapshotRefresh.rawFileName("東京|jp");
        String kyoto = SnapshotRefresh.rawFileName("京都|jp");

        assertThat(tokyo).isNotEqualTo(kyoto).matches("[a-z0-9-]+\\.json");
        // A partly ASCII name does not take the plain name of another city either.
        assertThat(SnapshotRefresh.rawFileName("ab ł|pl")).isNotEqualTo(SnapshotRefresh.rawFileName("ab|pl"));
    }
}
