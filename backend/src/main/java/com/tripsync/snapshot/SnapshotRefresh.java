package com.tripsync.snapshot;

import com.tripsync.planning.DestinationRules;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * One refresh of one destination's snapshot: the logic of the snapshot command, with its transport, clock and storage
 * injected so that tests use fixtures and saved public answers only.
 *
 * <p>Order: the destination key; the active snapshot (when it is fresh and the refresh is not forced, nothing is
 * requested); ONE bounded request; the parse; the checks against the active snapshot; the activation in one
 * transaction. A dry run does everything but the activation (and optionally saves the raw answer, public data, to a
 * directory the operator names). A failure at any step is returned as an outcome with a bare category and changes
 * nothing: the active snapshot stays. There is no retry here and nothing waits: the operator spaces the runs (at least
 * five seconds between requests to the Wikimedia services). The saved raw answer, when asked for, is written BEFORE it is
 * parsed or validated, so an answer that was refused can be reviewed too.
 */
public final class SnapshotRefresh {

    public static final int QUERY_LIMIT = 500;
    public static final int DEFAULT_RADIUS_METERS = 8_000;

    public record Request(String city, String country, double latitude, double longitude, int radiusMeters,
            List<String> languages, boolean dryRun, boolean force, Path saveRaw, boolean replaceLocation) {

        public Request(String city, String country, double latitude, double longitude, int radiusMeters,
                List<String> languages, boolean dryRun, boolean force, Path saveRaw) {
            this(city, country, latitude, longitude, radiusMeters, languages, dryRun, force, saveRaw, false);
        }
    }

    public enum Status {
        /** Written and active. */
        ACTIVATED,
        /** A dry run that would have been accepted. */
        DRY_RUN_ACCEPTED,
        /** The active snapshot is still fresh: nothing was requested. */
        SKIPPED_FRESH,
        /** An import of the answer the active snapshot already holds: nothing changed. */
        SKIPPED_ALREADY_IMPORTED,
        /** The answer was refused or the request failed: the active snapshot is unchanged. */
        FAILED
    }

    public record Outcome(Status status, String category, int rows, int places, int rejected, boolean limitReached) {

        static Outcome failed(String category) {
            return new Outcome(Status.FAILED, category, 0, 0, 0, false);
        }
    }

    private final WikidataTransport transport;
    private final SnapshotStore repository;
    private final SnapshotProperties properties;
    private final Clock clock;
    private final String userAgent;

    public SnapshotRefresh(WikidataTransport transport, SnapshotStore repository, SnapshotProperties properties,
            Clock clock, String userAgent) {
        this.transport = transport;
        this.repository = repository;
        this.properties = properties;
        this.clock = clock;
        this.userAgent = userAgent;
    }

    /**
     * Whether the active snapshot answers THIS request: the same policy and query versions, radius, languages and (within a
     * kilometre) centre. A bumped class list or another centre is refreshed even when the old snapshot is fresh.
     */
    private static boolean sameRequest(SnapshotMeta active, Request request) {
        double dLat = Math.toRadians(active.centreLatitude() - request.latitude());
        double dLon = Math.toRadians(active.centreLongitude() - request.longitude());
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(Math.toRadians(request.latitude()))
                * Math.cos(Math.toRadians(active.centreLatitude())) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        double metres = 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
        return active.classPolicyVersion().equals(WikidataClassPolicy.VERSION)
                && active.queryVersion().equals(WikidataClassPolicy.QUERY_VERSION)
                && active.radiusMeters() == request.radiusMeters() && active.languages().equals(request.languages())
                && metres <= 1_000;
    }

    private boolean near(SnapshotMeta meta, Request request) {
        return JdbcLandmarkSnapshots.distance(meta.centreLatitude(), meta.centreLongitude(), request.latitude(),
                request.longitude()) <= properties.maxCentreDistanceMeters();
    }

    /**
     * The file of a saved raw answer. A plain ASCII key keeps its readable name; any other (a city written in another
     * script) also gets a hash of the whole key, so that two destinations never share a file.
     */
    static String rawFileName(String key) {
        String slug = key.replaceAll("[^a-z0-9]+", "-");
        if (key.matches("[a-z0-9 ]+\\|[a-z]{2}")) {
            return slug + ".json";
        }
        try {
            byte[] hash = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(key.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return slug + "-" + java.util.HexFormat.of().formatHex(hash, 0, 6) + ".json";
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * Imports an answer that was fetched earlier, with the time it was fetched: the same parse, checks and activation as
     * a refresh, and no request. The caller has made sure that the answer is the one of {@link #query(Request)} and is
     * the one it says (see {@link SnapshotCli}). A snapshot fetched later is never replaced by it, the same answer is
     * not imported twice, and an answer already older than the maximum age is refused.
     */
    public Outcome importSaved(Request request, byte[] answer, Instant fetchedAt) {
        Optional<String> key = DestinationRules.key(request.city(), request.country());
        if (key.isEmpty() || request.country().length() != 2 || key.get().length() > 200) {
            return Outcome.failed("INVALID_DESTINATION");
        }
        Instant now = Instant.now(clock);
        if (fetchedAt.isAfter(now) || Duration.between(fetchedAt, now).compareTo(properties.maxStale()) > 0) {
            return Outcome.failed("FETCH_TIME_OUT_OF_RANGE");
        }
        int activeCount = 0;
        if (repository != null) {
            Optional<SnapshotMeta> active = repository.active(key.get());
            if (active.isPresent()) {
                boolean intact = repository.intact(active.get());
                boolean otherLocation = !near(active.get(), request);
                if (otherLocation && !request.replaceLocation()) {
                    return Outcome.failed("OTHER_LOCATION_SAME_NAME");
                }
                activeCount = otherLocation ? 0 : intact ? active.get().placeCount()
                        : repository.previous(key.get()).filter(p -> near(p, request) && repository.intact(p))
                                .map(SnapshotMeta::placeCount).orElse(0);
                if (intact && !otherLocation) {
                    long held = active.get().fetchedAt().getEpochSecond();
                    if (held == fetchedAt.getEpochSecond() && sameRequest(active.get(), request)) {
                        return new Outcome(Status.SKIPPED_ALREADY_IMPORTED, null, 0, activeCount, 0, false);
                    }
                    if (held > fetchedAt.getEpochSecond()) {
                        return Outcome.failed("OLDER_THAN_ACTIVE");
                    }
                }
            }
        }
        return accept(request, key.get(), answer, fetchedAt, activeCount, true);
    }

    /** The exact query of a request: what a saved answer must have been the answer to. */
    static String query(Request request) {
        return WikidataClassPolicy.query(request.latitude(), request.longitude(), request.radiusMeters(),
                request.languages(), QUERY_LIMIT);
    }

    public Outcome run(Request request) {
        Optional<String> key = DestinationRules.key(request.city(), request.country());
        if (key.isEmpty() || request.country().length() != 2 || key.get().length() > 200) {
            return Outcome.failed("INVALID_DESTINATION");
        }
        String sparql;
        try {
            sparql = WikidataClassPolicy.query(request.latitude(), request.longitude(), request.radiusMeters(),
                    request.languages(), QUERY_LIMIT);
        } catch (IllegalArgumentException e) {
            return Outcome.failed("INVALID_REQUEST");
        }
        int activeCount = 0;
        if (repository != null) {
            Optional<SnapshotMeta> active = repository.active(key.get());
            if (active.isPresent()) {
                // A damaged snapshot is never "fresh": it is fetched again, and the activation drops the damaged one.
                boolean intact = repository.intact(active.get());
                boolean otherLocation = !near(active.get(), request);
                if (otherLocation && !request.replaceLocation()) {
                    return Outcome.failed("OTHER_LOCATION_SAME_NAME"); // nothing is requested
                }
                activeCount = otherLocation ? 0 : intact ? active.get().placeCount()
                        : repository.previous(key.get()).filter(p -> near(p, request) && repository.intact(p))
                                .map(SnapshotMeta::placeCount).orElse(0);
                Duration age = Duration.between(active.get().fetchedAt(), Instant.now(clock));
                if (!request.force() && intact && !age.isNegative() && age.compareTo(properties.freshFor()) < 0
                        && sameRequest(active.get(), request)) {
                    return new Outcome(Status.SKIPPED_FRESH, null, 0, activeCount, 0, false);
                }
            }
        }
        byte[] answer;
        Instant fetchedAt;
        try {
            answer = transport.query(sparql, userAgent, WikidataTransport.DEADLINE);
            fetchedAt = Instant.now(clock);
        } catch (SnapshotException e) {
            return Outcome.failed(e.category());
        }
        if (request.saveRaw() != null) {
            try {
                Files.createDirectories(request.saveRaw());
                Files.write(request.saveRaw().resolve(rawFileName(key.get())), answer);
            } catch (java.io.IOException | RuntimeException e) {
                return Outcome.failed("RAW_NOT_SAVED");
            }
        }
        return accept(request, key.get(), answer, fetchedAt, activeCount, false);
    }

    private Outcome accept(Request request, String key, byte[] answer, Instant fetchedAt, int activeCount,
            boolean imported) {
        WikidataSnapshotParser.Parsed parsed;
        try {
            parsed = WikidataSnapshotParser.parse(answer, request.languages());
        } catch (SnapshotException e) {
            return Outcome.failed(e.category());
        }
        SnapshotRules.Verdict verdict = SnapshotRules.check(parsed, activeCount, QUERY_LIMIT, request.latitude(),
                request.longitude(), request.radiusMeters());
        if (!verdict.accepted()) {
            return new Outcome(Status.FAILED, "REJECTED:" + String.join(",", verdict.reasons()), parsed.rows(),
                    parsed.places().size(), parsed.rejectedTotal(), verdict.limitReached());
        }
        if (request.dryRun() || repository == null) {
            return new Outcome(Status.DRY_RUN_ACCEPTED, null, parsed.rows(), parsed.places().size(),
                    parsed.rejectedTotal(), verdict.limitReached());
        }
        try {
            SnapshotStore.Draft draft = new SnapshotStore.Draft(key, request.latitude(), request.longitude(),
                    request.radiusMeters(), WikidataClassPolicy.QUERY_VERSION, WikidataClassPolicy.VERSION,
                    request.languages(), WikidataTransport.host(), fetchedAt, parsed.rejectedTotal(), QUERY_LIMIT,
                    JdbcLandmarkSnapshots.ATTRIBUTION, parsed, properties.maxCentreDistanceMeters(),
                    request.replaceLocation());
            if (imported) {
                repository.activateIfNewer(draft);
            } else {
                repository.activate(draft);
            }
        } catch (SnapshotException e) {
            return Outcome.failed(e.category());
        } catch (RuntimeException e) {
            return Outcome.failed("DATABASE_ERROR");
        }
        return new Outcome(Status.ACTIVATED, null, parsed.rows(), parsed.places().size(), parsed.rejectedTotal(),
                verdict.limitReached());
    }
}
