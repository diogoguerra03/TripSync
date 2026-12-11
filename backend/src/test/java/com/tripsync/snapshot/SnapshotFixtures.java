package com.tripsync.snapshot;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** Synthetic Wikidata answers (made-up QIDs, names and positions) and an in-memory store. Nothing here is a real answer. */
final class SnapshotFixtures {

    static final JsonMapper JSON = JsonMapper.builder().build();
    static final double LAT = 38.7;
    static final double LON = -9.15;
    static final List<String> LANGUAGES = List.of("pt", "en");

    private SnapshotFixtures() {
    }

    /** One binding of a SPARQL answer; {@code labels} follow {@code LANGUAGES} as l0, l1. */
    static ObjectNode row(String item, String loc, Object sitelinks, boolean museum, boolean heritage, boolean unesco,
            String... labels) {
        ObjectNode b = JSON.createObjectNode();
        b.putObject("item").put("type", "uri").put("value", item);
        b.putObject("loc").put("type", "literal").put("datatype", "http://www.opengis.net/ont/geosparql#wktLiteral")
                .put("value", loc);
        if (sitelinks != null) {
            b.putObject("sitelinks").put("type", "literal").put("value", String.valueOf(sitelinks));
        }
        b.putObject("museum").put("type", "literal").put("value", String.valueOf(museum));
        b.putObject("heritage").put("type", "literal").put("value", String.valueOf(heritage));
        b.putObject("unesco").put("type", "literal").put("value", String.valueOf(unesco));
        for (int i = 0; i < labels.length; i++) {
            if (labels[i] != null) {
                b.putObject("l" + i).put("type", "literal").put("value", labels[i]);
            }
        }
        return b;
    }

    static ObjectNode good(int n) {
        return row("http://www.wikidata.org/entity/Q" + (1000 + n), point(n), 10 + n, n % 5 == 0, n % 3 == 0, n % 7 == 0,
                "Lugar " + n, "Place " + n);
    }

    static String point(int n) {
        return "Point(" + (LON + n * 0.002) + " " + (LAT + n * 0.001) + ")";
    }

    static byte[] answer(List<? extends ObjectNode> rows) {
        ObjectNode root = JSON.createObjectNode();
        root.putObject("head").putArray("vars");
        ArrayNode bindings = root.putObject("results").putArray("bindings");
        rows.forEach(bindings::add);
        return JSON.writeValueAsString(root).getBytes(StandardCharsets.UTF_8);
    }

    static byte[] goodAnswer(int count) {
        List<ObjectNode> rows = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            rows.add(good(i));
        }
        return answer(rows);
    }

    static WikidataSnapshotParser.Parsed parsed(int count) {
        return WikidataSnapshotParser.parse(goodAnswer(count), LANGUAGES);
    }

    static SnapshotStore.Draft draft(String key, int count, Instant fetchedAt) {
        WikidataSnapshotParser.Parsed parsed = parsed(count);
        return new SnapshotStore.Draft(key, LAT, LON, 8000, WikidataClassPolicy.QUERY_VERSION, WikidataClassPolicy.VERSION,
                LANGUAGES, WikidataTransport.host(), fetchedAt, parsed.rejectedTotal(), SnapshotRefresh.QUERY_LIMIT,
                JdbcLandmarkSnapshots.ATTRIBUTION, parsed);
    }

    /** The contract of {@link SnapshotStore} in memory (the real atomicity is tested on PostgreSQL). */
    static class MemoryStore implements SnapshotStore {

        final Map<String, SnapshotMeta> active = new LinkedHashMap<>();
        final Map<String, SnapshotMeta> previous = new LinkedHashMap<>();
        final Map<UUID, List<SnapshotPlace>> places = new LinkedHashMap<>();
        int activations;
        int placeReads;
        RuntimeException failure;

        @Override
        public SnapshotMeta activate(Draft draft) {
            if (failure != null) {
                throw failure;
            }
            // As the real store: the size of a damaged snapshot is no measure of the new answer.
            SnapshotMeta current = active.get(draft.destinationKey());
            int measure = current != null && current.matches(places.get(current.id())) ? current.placeCount() : 0;
            SnapshotRules.Verdict verdict = SnapshotRules.check(draft.parsed(), measure, draft.queryLimit());
            if (!verdict.accepted()) {
                throw new SnapshotException("REJECTED:" + String.join(",", verdict.reasons()));
            }
            SnapshotMeta old = active.get(draft.destinationKey());
            if (old != null) {
                previous.put(draft.destinationKey(), old);
            }
            UUID id = UUID.randomUUID();
            SnapshotMeta meta = new SnapshotMeta(id, draft.destinationKey(), "ACTIVE", draft.centreLatitude(),
                    draft.centreLongitude(), draft.radiusMeters(), draft.queryVersion(), draft.classPolicyVersion(),
                    draft.languages(), draft.endpointHost(), draft.fetchedAt(), draft.fetchedAt(),
                    draft.parsed().places().size(), draft.rejectedCount(),
                    SnapshotMeta.checksum(draft.destinationKey(), draft.centreLatitude(), draft.centreLongitude(),
                            draft.radiusMeters(), draft.queryVersion(), draft.classPolicyVersion(), draft.languages(),
                            draft.fetchedAt(), draft.parsed().places()));
            active.put(draft.destinationKey(), meta);
            places.put(id, draft.parsed().places());
            activations++;
            return meta;
        }

        @Override
        public Optional<SnapshotMeta> active(String key) {
            if (failure != null) {
                throw failure;
            }
            return Optional.ofNullable(active.get(key));
        }

        @Override
        public Optional<SnapshotMeta> previous(String key) {
            return Optional.ofNullable(previous.get(key));
        }

        @Override
        public List<SnapshotPlace> places(UUID id, int max) {
            placeReads++;
            return places.getOrDefault(id, List.of());
        }
    }

    /** A transport that answers from a script and records what it was asked. */
    static final class FakeTransport implements WikidataTransport {

        final List<String> queries = new ArrayList<>();
        final List<String> agents = new ArrayList<>();
        byte[] answer = goodAnswer(30);
        SnapshotException failure;

        @Override
        public byte[] query(String sparql, String userAgent, java.time.Duration deadline) {
            queries.add(sparql);
            agents.add(userAgent);
            if (failure != null) {
                throw failure;
            }
            return answer;
        }
    }
}
