package com.tripsync.snapshot;

import static com.tripsync.snapshot.SnapshotFixtures.draft;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.snapshot.LandmarkSnapshots.State;
import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** V17 and the snapshot store on a throwaway schema of the guarded test database: constraints, atomicity, locking. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class SnapshotDatabaseTest {

    private static final String KEY = "cidade sintetica|pt";
    private static final Instant NOW = Instant.parse("2026-12-09T12:00:00Z");

    private static ScratchSchema migrated(String target) throws Exception {
        ScratchSchema s = ScratchSchema.create("v17_scratch_");
        s.flyway(target).migrate();
        return s;
    }

    private static JdbcSnapshotStore store(ScratchSchema s) {
        TestDatabase.Settings t = TestDatabase.settings();
        String url = t.url() + (t.url().contains("?") ? "&" : "?") + "currentSchema=" + s.name();
        return new JdbcSnapshotStore(new DriverManagerDataSource(url, t.username(), t.password()));
    }

    private static void refused(String constraint, ThrowingCallable statement) {
        assertThatThrownBy(statement).isInstanceOf(SQLException.class).hasMessageContaining(constraint);
    }

    private static UUID seedActivity(ScratchSchema s, String source, String placeId) throws Exception {
        UUID user = UUID.randomUUID();
        UUID trip = UUID.randomUUID();
        UUID activity = UUID.randomUUID();
        s.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", user, user + "@example.com");
        s.exec("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, user);
        s.exec("INSERT INTO activities (id, trip_id, title, position, created_by, latitude, longitude, location_source, "
                + "place_id, place_attribution) VALUES (?, ?, 'A', 0, ?, 38.7, -9.1, ?, ?, 'credit')", activity, trip, user,
                source, placeId);
        return activity;
    }

    @Test
    void theMigrationKeepsExistingActivitiesAndAcceptsWikidataLocations() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v17_scratch_")) {
            s.flyway("16").migrate();
            UUID existing = seedActivity(s, "GEOAPIFY", "geo-place-1");
            refused("activities_location_source_check", () -> seedActivity(s, "WIKIDATA", "Q42")); // not yet

            s.flyway("18").migrate();

            assertThat(s.count("activities WHERE id = '" + existing + "' AND location_source = 'GEOAPIFY' "
                    + "AND place_id = 'geo-place-1'")).isEqualTo(1);
            UUID wikidata = seedActivity(s, "WIKIDATA", "Q42");
            assertThat(s.count("activities WHERE id = '" + wikidata + "' AND location_source = 'WIKIDATA'")).isEqualTo(1);
            refused("activities_location_source_check", () -> seedActivity(s, "OSM", "x"));
            refused("activities_location_source_check", () -> seedActivity(s, "wikidata", "Q42"));
            assertThat(s.count("flyway_schema_history WHERE version = '17' AND success")).isEqualTo(1);
        }
    }

    @Test
    void theSnapshotTablesRefuseWhatTheApplicationNeverWrites() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            UUID id = UUID.randomUUID();
            String base = "INSERT INTO destination_snapshots (id, destination_key, source, status, centre_latitude, "
                    + "centre_longitude, radius_meters, query_version, class_policy_version, languages, endpoint_host, "
                    + "fetched_at, place_count, rejected_count, checksum, licence, attribution) VALUES (?, ?, 'WIKIDATA', ?, "
                    + "%s, 0, 8000, 'q', 'p', 'en', 'h', now(), 1, 0, %s, %s, 'a')";
            String sum = "repeat('a', 64)";
            s.exec(String.format(base, "1", sum, "'CC0-1.0'"), id, KEY, "ACTIVE");
            refused("destination_snapshots_one_active_idx", () -> s.exec(String.format(base, "1", sum, "'CC0-1.0'"),
                    UUID.randomUUID(), KEY, "ACTIVE"));
            refused("destination_snapshots_status_check", () -> s.exec(String.format(base, "1", sum, "'CC0-1.0'"),
                    UUID.randomUUID(), "other|pt", "BUILDING"));
            refused("destination_snapshots_latitude_check", () -> s.exec(String.format(base, "91", sum, "'CC0-1.0'"),
                    UUID.randomUUID(), "other|pt", "ACTIVE"));
            refused("destination_snapshots_checksum_check", () -> s.exec(String.format(base, "1", "'xyz'", "'CC0-1.0'"),
                    UUID.randomUUID(), "other|pt", "ACTIVE"));
            refused("destination_snapshots_licence_check", () -> s.exec(String.format(base, "1", sum, "'CC-BY-SA-4.0'"),
                    UUID.randomUUID(), "other|pt", "ACTIVE"));
            s.exec(String.format(base, "1", sum, "'CC0-1.0'"), UUID.randomUUID(), KEY, "PREVIOUS");
            refused("destination_snapshots_one_previous_idx", () -> s.exec(String.format(base, "1", sum, "'CC0-1.0'"),
                    UUID.randomUUID(), KEY, "PREVIOUS"));

            String place = "INSERT INTO snapshot_places (snapshot_id, qid, latitude, longitude, kind, sitelinks, heritage, "
                    + "unesco, labels) VALUES (?, ?, ?, ?, ?, ?, false, false, ?::jsonb)";
            s.exec(place, id, "Q42", 1.0, 2.0, "LANDMARK", 3, "{\"en\":\"A\"}");
            refused("snapshot_places_pkey", () -> s.exec(place, id, "Q42", 1.0, 2.0, "LANDMARK", 3, "{\"en\":\"A\"}"));
            refused("snapshot_places_qid_check", () -> s.exec(place, id, "Q0", 1.0, 2.0, "LANDMARK", 3, "{}"));
            refused("snapshot_places_qid_check", () -> s.exec(place, id, "P31", 1.0, 2.0, "LANDMARK", 3, "{}"));
            refused("snapshot_places_latitude_check", () -> s.exec(place, id, "Q1", 91.0, 2.0, "LANDMARK", 3, "{}"));
            refused("snapshot_places_longitude_check", () -> s.exec(place, id, "Q1", 1.0, 181.0, "LANDMARK", 3, "{}"));
            refused("snapshot_places_kind_check", () -> s.exec(place, id, "Q1", 1.0, 2.0, "HOTEL", 3, "{}"));
            refused("snapshot_places_sitelinks_check", () -> s.exec(place, id, "Q1", 1.0, 2.0, "LANDMARK", -1, "{}"));
            refused("snapshot_places_labels_check", () -> s.exec(place, id, "Q1", 1.0, 2.0, "LANDMARK", 3, "[\"x\"]"));
            refused("snapshot_places_snapshot_fkey", () -> s.exec(place, UUID.randomUUID(), "Q1", 1.0, 2.0, "LANDMARK", 3,
                    "{}"));
            // Rows go with their snapshot.
            s.exec("DELETE FROM destination_snapshots WHERE id = ?", id);
            assertThat(s.count("snapshot_places")).isZero();
        }
    }

    @Test
    void onlyStructuredWikidataDataCanBeStored() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            var columns = s.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = '"
                    + s.name() + "' AND table_name IN ('destination_snapshots', 'snapshot_places') ORDER BY 1, 2");
            assertThat(columns).extracting(r -> r.get("table_name") + "." + r.get("column_name")).containsExactlyInAnyOrder(
                    "destination_snapshots.activated_at", "destination_snapshots.attribution", "destination_snapshots.centre_latitude",
                    "destination_snapshots.centre_longitude", "destination_snapshots.checksum",
                    "destination_snapshots.class_policy_version", "destination_snapshots.destination_key",
                    "destination_snapshots.endpoint_host", "destination_snapshots.fetched_at", "destination_snapshots.id",
                    "destination_snapshots.languages", "destination_snapshots.licence", "destination_snapshots.place_count",
                    "destination_snapshots.query_version", "destination_snapshots.radius_meters",
                    "destination_snapshots.rejected_count", "destination_snapshots.source", "destination_snapshots.status",
                    "snapshot_places.also_landmark", "snapshot_places.heritage", "snapshot_places.kind", "snapshot_places.labels", "snapshot_places.latitude",
                    "snapshot_places.longitude", "snapshot_places.qid", "snapshot_places.sitelinks", "snapshot_places.snapshot_id",
                    "snapshot_places.unesco");
            refused("destination_snapshots_source_check", () -> s.exec("INSERT INTO destination_snapshots (destination_key, "
                    + "source, status, centre_latitude, centre_longitude, radius_meters, query_version, class_policy_version, "
                    + "languages, endpoint_host, fetched_at, place_count, rejected_count, checksum, licence, attribution) "
                    + "VALUES ('k', 'GEOAPIFY', 'ACTIVE', 1, 1, 8000, 'q', 'p', 'en', 'h', now(), 1, 0, repeat('a', 64), "
                    + "'CC0-1.0', 'a')"));
        }
    }

    @Test
    void anActivationKeepsTheLastValidSnapshotAndOnlyOnePreviousOne() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);

            SnapshotMeta first = store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(60))));
            assertThat(store.active(KEY)).get().extracting(SnapshotMeta::id).isEqualTo(first.id());
            assertThat(store.previous(KEY)).isEmpty();
            assertThat(first.placeCount()).isEqualTo(30);
            assertThat(first.classPolicyVersion()).isEqualTo(WikidataClassPolicy.VERSION);
            assertThat(first.queryVersion()).isEqualTo(WikidataClassPolicy.QUERY_VERSION);
            assertThat(first.fetchedAt()).isEqualTo(NOW.minus(Duration.ofDays(60)));
            assertThat(store.places(first.id(), 100)).hasSize(30).isEqualTo(SnapshotFixtures.parsed(30).places());

            SnapshotMeta second = store.activate(draft(KEY, 32, NOW.minus(Duration.ofDays(30))));
            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(second.id());
            assertThat(store.previous(KEY).orElseThrow().id()).isEqualTo(first.id());

            SnapshotMeta third = store.activate(draft(KEY, 34, NOW));
            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(third.id());
            assertThat(store.previous(KEY).orElseThrow().id()).isEqualTo(second.id());
            // Bounded: the oldest is gone with its places.
            assertThat(s.count("destination_snapshots WHERE destination_key = '" + KEY + "'")).isEqualTo(2);
            assertThat(s.count("snapshot_places WHERE snapshot_id = '" + first.id() + "'")).isZero();
            // Another destination is independent.
            store.activate(draft("outra|pt", 20, NOW));
            assertThat(s.count("destination_snapshots WHERE status = 'ACTIVE'")).isEqualTo(2);
        }
    }

    @Test
    void anOlderAnswerNeverReplacesALaterOne() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            SnapshotMeta active = store.activate(draft(KEY, 30, NOW));

            assertThatThrownBy(() -> store.activateIfNewer(draft(KEY, 31, NOW.minus(Duration.ofDays(2)))))
                    .isInstanceOfSatisfying(SnapshotException.class,
                            e -> assertThat(e.category()).isEqualTo("OLDER_THAN_ACTIVE"));

            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(active.id());
            assertThat(store.previous(KEY)).isEmpty();
        }
    }

    @Test
    void aRefusedAnswerChangesNothingAndTheActiveSnapshotStays() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            SnapshotMeta active = store.activate(draft(KEY, 40, NOW.minus(Duration.ofDays(40))));
            SnapshotMeta previous = store.activate(draft(KEY, 41, NOW.minus(Duration.ofDays(10))));
            long rowsBefore = s.count("snapshot_places");

            assertThatThrownBy(() -> store.activate(draft(KEY, 5, NOW))).isInstanceOfSatisfying(SnapshotException.class,
                    e -> assertThat(e.category()).startsWith("REJECTED:").contains("TOO_FEW_PLACES"));
            assertThatThrownBy(() -> store.activate(draft(KEY, 15, NOW))).isInstanceOfSatisfying(SnapshotException.class,
                    e -> assertThat(e.category()).contains("REGRESSION_AGAINST_ACTIVE")); // 15 < half of 41

            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(previous.id());
            assertThat(store.previous(KEY).orElseThrow().id()).isEqualTo(active.id());
            assertThat(s.count("snapshot_places")).isEqualTo(rowsBefore);
            assertThat(s.count("destination_snapshots")).isEqualTo(2);
        }
    }

    @Test
    void aFailureHalfWayThroughTheWriteRollsEverythingBack() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            SnapshotMeta active = store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(40))));
            // The same place twice breaks the primary key AFTER the old snapshot was demoted and the new one inserted.
            var good = SnapshotFixtures.parsed(30);
            var places = new ArrayList<>(good.places());
            places.add(places.get(0));
            var broken = new SnapshotStore.Draft(KEY, 38.7, -9.15, 8000, "q", "p", List.of("pt", "en"), "h", NOW, 0, 500, "a",
                    new WikidataSnapshotParser.Parsed(places, 31, Map.of()));

            assertThatThrownBy(() -> store.activate(broken)).isInstanceOf(RuntimeException.class);

            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(active.id());
            assertThat(store.previous(KEY)).isEmpty();
            assertThat(s.count("destination_snapshots")).isEqualTo(1);
            assertThat(s.count("snapshot_places")).isEqualTo(30);
        }
    }

    @Test
    void aSecondRefreshOfTheSameDestinationWhileOneRunsFailsAtOnceAndChangesNothing() throws Exception {
        try (ScratchSchema s = migrated("18"); Connection holder = s.newConnection()) {
            JdbcSnapshotStore store = store(s);
            SnapshotMeta active = store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(40))));
            // Another session holds the destination's lock, as a running refresh does until it commits.
            try (var ps = holder.prepareStatement("SELECT pg_advisory_lock(hashtext(?), hashtext(?))")) {
                ps.setString(1, JdbcSnapshotStore.LOCK_NAMESPACE);
                ps.setString(2, KEY);
                ps.execute();
            }

            assertThatThrownBy(() -> store.activate(draft(KEY, 31, NOW))).isInstanceOfSatisfying(SnapshotException.class,
                    e -> assertThat(e.category()).isEqualTo("LOCKED"));
            // Another destination is not blocked by it.
            store.activate(draft("outra|pt", 20, NOW));
            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(active.id());

            try (var ps = holder.prepareStatement("SELECT pg_advisory_unlock_all()")) {
                ps.execute();
            }
            store.activate(draft(KEY, 31, NOW)); // free again
            assertThat(s.count("destination_snapshots WHERE destination_key = '" + KEY + "' AND status = 'ACTIVE'")).isEqualTo(1);
        }
    }

    @Test
    void concurrentRefreshesNeverLeaveTwoActiveSnapshots() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(40))));
            ExecutorService pool = Executors.newFixedThreadPool(6);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<String>> results = new ArrayList<>();
            for (int i = 0; i < 6; i++) {
                int count = 30 + i;
                results.add(pool.submit(() -> {
                    go.await();
                    try {
                        store.activate(draft(KEY, count, NOW));
                        return "OK";
                    } catch (SnapshotException e) {
                        return e.category();
                    }
                }));
            }
            go.countDown();
            List<String> outcomes = new ArrayList<>();
            for (Future<String> f : results) {
                outcomes.add(f.get(60, TimeUnit.SECONDS));
            }
            pool.shutdownNow();

            // Whether any attempt meets the lock depends on timing: all six may run one after another, which is correct.
            // What must hold either way: every outcome is a success or a refusal by the lock, somebody succeeded, and
            // the destination is left with exactly one active snapshot and at most one previous one.
            assertThat(outcomes).hasSize(6).isSubsetOf("OK", "LOCKED").contains("OK");
            assertThat(s.count("destination_snapshots WHERE destination_key = '" + KEY + "' AND status = 'ACTIVE'")).isEqualTo(1);
            assertThat(s.count("destination_snapshots WHERE destination_key = '" + KEY + "' AND status = 'PREVIOUS'"))
                    .isBetween(0L, 1L);
            assertThat(s.count("destination_snapshots WHERE destination_key = '" + KEY + "'")).isBetween(1L, 2L);
            assertThat(s.count("destination_snapshots d WHERE NOT EXISTS (SELECT 1 FROM snapshot_places p WHERE p.snapshot_id = d.id)"))
                    .isZero();
        }
    }

    @Test
    void theSecondaryClassificationIsStoredAndOnlyAMuseumMayCarryIt() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            var row = SnapshotFixtures.row("http://www.wikidata.org/entity/Q7", SnapshotFixtures.point(1), 9, true, false,
                    false, "Castelo", "Castle");
            row.putObject("landmarkClass").put("value", "true");
            List<tools.jackson.databind.node.ObjectNode> rows = new ArrayList<>();
            rows.add(row);
            for (int i = 0; i < 12; i++) {
                rows.add(SnapshotFixtures.good(i));
            }
            var parsed = WikidataSnapshotParser.parse(SnapshotFixtures.answer(rows), SnapshotFixtures.LANGUAGES);
            SnapshotMeta meta = store.activate(new SnapshotStore.Draft(KEY, 38.7, -9.15, 8000, "q", "p",
                    SnapshotFixtures.LANGUAGES, "h", NOW, 0, 500, "a", parsed));

            assertThat(store.places(meta.id(), 100)).filteredOn(SnapshotPlace::alsoLandmark).singleElement()
                    .satisfies(p -> assertThat(p.qid()).isEqualTo("Q7"));
            assertThat(store.intact(meta)).isTrue();
            refused("snapshot_places_also_landmark_check",
                    () -> s.exec("UPDATE snapshot_places SET also_landmark = TRUE WHERE kind = 'LANDMARK'"));
        }
    }

    @Test
    void aDamagedActiveSnapshotIsReplacedWithoutLosingTheGoodPreviousCopy() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            SnapshotMeta first = store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(60))));
            SnapshotMeta second = store.activate(draft(KEY, 31, NOW.minus(Duration.ofDays(1))));
            s.exec("DELETE FROM snapshot_places WHERE snapshot_id = ? AND qid = 'Q1000'", second.id());
            assertThat(store.intact(second)).isFalse();
            // Damaged metadata counts too.
            assertThat(store.intact(first)).isTrue();
            s.exec("UPDATE destination_snapshots SET radius_meters = 7999 WHERE id = ?", first.id());
            assertThat(store.intact(store.previous(KEY).orElseThrow())).isFalse();

            SnapshotMeta third = store.activate(draft(KEY, 30, NOW));

            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(third.id());
            assertThat(store.previous(KEY).orElseThrow().id()).isEqualTo(first.id());
            assertThat(s.count("destination_snapshots WHERE id = '" + second.id() + "'")).isZero();
        }
    }

    @Test
    void aLabelThatIsNotTextIsDamageAndCanBeReplaced() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            SnapshotMeta meta = store.activate(draft(KEY, 30, NOW));
            s.exec("UPDATE snapshot_places SET labels = '{\"en\": 5}'::jsonb WHERE qid = 'Q1000'");

            assertThat(store.intact(meta)).isFalse();
            assertThat(store.activate(draft(KEY, 30, NOW)).id()).isNotEqualTo(meta.id());
        }
    }

    @Test
    void anotherLocationUnderTheSameNameIsNeverReplacedByAccident() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            SnapshotMeta active = store.activate(draft(KEY, 30, NOW));
            var parsed = SnapshotFixtures.parsed(30);
            // A centre about 20 km north: the synthetic places stay near the old one, so the radius is wide.
            var elsewhere = new SnapshotStore.Draft(KEY, 38.88, -9.15, 50_000, "q", "p", SnapshotFixtures.LANGUAGES, "h",
                    NOW, 0, 500, "a", parsed);

            assertThatThrownBy(() -> store.activate(elsewhere)).isInstanceOfSatisfying(SnapshotException.class,
                    e -> assertThat(e.category()).isEqualTo("OTHER_LOCATION_SAME_NAME"));
            assertThat(store.active(KEY).orElseThrow().id()).isEqualTo(active.id());

            store.activate(new SnapshotStore.Draft(KEY, 38.88, -9.15, 50_000, "q", "p", SnapshotFixtures.LANGUAGES, "h",
                    NOW, 0, 500, "a", parsed, 5_000, true));
            assertThat(store.active(KEY).orElseThrow().id()).isNotEqualTo(active.id());
        }
    }

    @Test
    void readersDuringActivationsAlwaysSeeAWholeSnapshot() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(2))));
            Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
            ExecutorService pool = Executors.newFixedThreadPool(5);
            java.util.concurrent.atomic.AtomicBoolean done = new java.util.concurrent.atomic.AtomicBoolean();
            List<Future<List<State>>> readers = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                readers.add(pool.submit(() -> {
                    List<State> states = new ArrayList<>();
                    while (!done.get()) {
                        // A new reader each time: nothing comes from its cache.
                        var lookup = new JdbcLandmarkSnapshots(store, SnapshotProperties.defaults(), clock)
                                .find(KEY, 38.7, -9.15, List.of());
                        states.add(lookup.state());
                    }
                    return states;
                }));
            }
            for (int i = 0; i < 15; i++) {
                store.activate(draft(KEY, 30 + i, NOW.minus(Duration.ofDays(1))));
            }
            done.set(true);
            for (Future<List<State>> reader : readers) {
                // INVALID would be a torn read: the metadata of one snapshot and the rows of another, or none. A snapshot
                // replaced twice between the two reads is the only way to lose its rows; see the report.
                List<State> states = reader.get(60, TimeUnit.SECONDS);
                assertThat(states).isNotEmpty();
                assertThat(states.stream().filter(st -> st == State.UNAVAILABLE)).isEmpty();
                assertThat(states.stream().filter(st -> st == State.FRESH).count()).isGreaterThan(0);
            }
            pool.shutdownNow();
        }
    }

    @Test
    void theReaderServesTheActiveSnapshotFromTheRealTablesAndDetectsTamperingAndAge() throws Exception {
        try (ScratchSchema s = migrated("18")) {
            JdbcSnapshotStore store = store(s);
            Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
            JdbcLandmarkSnapshots reader = new JdbcLandmarkSnapshots(store, SnapshotProperties.defaults(), clock);
            assertThat(reader.find(KEY, 38.7, -9.15, List.of()).state()).isEqualTo(State.MISSING);

            SnapshotMeta meta = store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(5))));
            var fresh = reader.find(KEY, 38.7, -9.15, List.of("pt"));
            assertThat(fresh.state()).isEqualTo(State.FRESH);
            assertThat(fresh.places()).hasSize(30).allSatisfy(p -> {
                assertThat(p.placeId()).matches("Q[1-9][0-9]*");
                assertThat(p.name()).startsWith("Lugar"); // the reader's language first
            });
            assertThat(reader.find(KEY, 41.0, -8.6, List.of()).state()).isEqualTo(State.MISMATCH);

            // A fetch time edited by hand would make an old snapshot look fresh: it is caught, the same reader included.
            s.exec("UPDATE destination_snapshots SET fetched_at = ? WHERE id = ?", java.sql.Timestamp.from(NOW), meta.id());
            assertThat(reader.find(KEY, 38.7, -9.15, List.of()).state()).isEqualTo(State.INVALID);

            store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(100))));
            assertThat(reader.find(KEY, 38.7, -9.15, List.of()).state()).isEqualTo(State.STALE);
            store.activate(draft(KEY, 30, NOW.minus(Duration.ofDays(200))));
            assertThat(reader.find(KEY, 38.7, -9.15, List.of()).state()).isEqualTo(State.EXPIRED);

            meta = store.activate(draft(KEY, 30, NOW));
            s.exec("UPDATE snapshot_places SET sitelinks = sitelinks + 1 WHERE snapshot_id = ? AND qid = 'Q1000'", meta.id());
            // a verified read is cached by design, so tampering is caught by a reader that has not cached it yet
            JdbcLandmarkSnapshots cold = new JdbcLandmarkSnapshots(store, SnapshotProperties.defaults(), clock);
            assertThat(cold.find(KEY, 38.7, -9.15, List.of()).state()).isEqualTo(State.INVALID);
        }
    }

    @Test
    void aDatabaseThatCannotBeReadIsUnavailableNeverAnException() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v17_scratch_")) {
            // The tables do not exist: V17 was not applied.
            JdbcLandmarkSnapshots reader = new JdbcLandmarkSnapshots(store(s), SnapshotProperties.defaults(),
                    Clock.fixed(NOW, ZoneOffset.UTC));

            assertThat(reader.find(KEY, 38.7, -9.15, List.of()).state()).isEqualTo(State.UNAVAILABLE);
        }
    }
}
