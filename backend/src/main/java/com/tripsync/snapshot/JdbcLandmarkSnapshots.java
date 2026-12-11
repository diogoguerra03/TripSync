package com.tripsync.snapshot;

import com.tripsync.common.TextRules;
import com.tripsync.itinerary.PlaceSource;
import com.tripsync.places.CandidateProvider.FoundPlace;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The reader of the active snapshot of a destination. One short read of our own tables (no provider, no network).
 *
 * <p>A snapshot is used when it is for this place (its centre is within {@code maxCentreDistanceMeters} of the one
 * asked about: two cities may share a name), it is intact (the checksum of its rows matches the one stored when it was
 * activated), it is not from the future and it is at most {@code maxStale} old; it is FRESH up to {@code freshFor} and
 * STALE after. Anything else, or any database problem, is a lookup without places and the caller falls back to the
 * provider's places alone. A refresh is never started from here.
 */
public final class JdbcLandmarkSnapshots implements LandmarkSnapshots {

    private static final Logger log = LoggerFactory.getLogger(JdbcLandmarkSnapshots.class);
    /** What is shown as the credit of a snapshot place. */
    public static final String ATTRIBUTION = "Wikidata (CC0 1.0)";
    static final int MAX_PLACES = 2000;
    private static final Duration CLOCK_SKEW = Duration.ofDays(1);
    private static final Duration CACHE_FOR = Duration.ofMinutes(10);
    private static final int MAX_CACHED = 64;

    private final SnapshotReads repository;
    private final java.util.concurrent.ConcurrentHashMap<java.util.UUID, Loaded> loaded = new java.util.concurrent.ConcurrentHashMap<>();
    private final SnapshotProperties properties;
    private final Clock clock;

    public JdbcLandmarkSnapshots(SnapshotReads repository, SnapshotProperties properties, Clock clock) {
        this.repository = repository;
        this.properties = properties;
        this.clock = clock;
    }

    @Override
    public Lookup find(String destinationKey, double latitude, double longitude, List<String> preferredLanguages) {
        try {
            Optional<SnapshotMeta> active = repository.active(destinationKey);
            if (active.isEmpty()) {
                return Lookup.none(State.MISSING);
            }
            SnapshotMeta meta = active.get();
            if (distance(meta.centreLatitude(), meta.centreLongitude(), latitude, longitude)
                    > properties.maxCentreDistanceMeters()) {
                return Lookup.none(State.MISMATCH);
            }
            Duration age = Duration.between(meta.fetchedAt(), Instant.now(clock));
            if (age.compareTo(CLOCK_SKEW.negated()) < 0) {
                return Lookup.none(State.INVALID);
            }
            if (age.compareTo(properties.maxStale()) > 0) {
                return Lookup.none(State.EXPIRED);
            }
            List<SnapshotPlace> places = verifiedPlaces(meta);
            if (places == null) {
                return Lookup.none(State.INVALID);
            }
            List<String> chain = chain(preferredLanguages, meta.languages());
            List<FoundPlace> found = new ArrayList<>();
            for (SnapshotPlace place : places) {
                FoundPlace converted = convert(place, chain);
                if (converted != null) {
                    found.add(converted);
                }
            }
            return new Lookup(age.compareTo(properties.freshFor()) <= 0 ? State.FRESH : State.STALE, found);
        } catch (RuntimeException e) {
            // Class only: a message could carry SQL, a connection string or a value.
            log.warn("Destination snapshot unavailable: {}", e.getClass().getSimpleName());
            return Lookup.none(State.UNAVAILABLE);
        }
    }

    /** What was read and verified for one snapshot, kept briefly: the metadata is read every time, so a new activation shows. */
    private record Loaded(SnapshotMeta meta, List<SnapshotPlace> places, Instant at) {
    }

    /** The snapshot's places, read once per {@code CACHE_FOR} and checked against the count and checksum; null if they do not match. */
    private List<SnapshotPlace> verifiedPlaces(SnapshotMeta meta) {
        Instant now = Instant.now(clock);
        Loaded cached = loaded.get(meta.id());
        if (cached != null && cached.meta().equals(meta) && Duration.between(cached.at(), now).compareTo(CACHE_FOR) < 0
                && !Duration.between(cached.at(), now).isNegative()) {
            return cached.places();
        }
        List<SnapshotPlace> places = repository.places(meta.id(), MAX_PLACES);
        if (!meta.matches(places)) {
            loaded.remove(meta.id());
            return null;
        }
        if (loaded.size() >= MAX_CACHED) {
            loaded.clear(); // a few destinations at a time: the simplest bound
        }
        loaded.put(meta.id(), new Loaded(meta, places, now));
        return places;
    }

    /** The reader's languages, then the snapshot's own (the local ones first), then English, then the rest in order. */
    public static List<String> chain(List<String> preferred, List<String> snapshotLanguages) {
        Set<String> chain = new LinkedHashSet<>();
        for (String language : preferred) {
            if (WikidataClassPolicy.validLanguage(language)) {
                chain.add(language);
            }
        }
        snapshotLanguages.stream().filter(l -> !l.equals("en")).forEach(chain::add);
        chain.add("en");
        chain.add("mul");
        return List.copyOf(chain);
    }

    /** The place as a candidate of the pipeline, or null when it has no usable name. */
    public static FoundPlace convert(SnapshotPlace place, List<String> chain) {
        String name = null;
        for (String language : chain) {
            String label = place.labels().get(language);
            if (label != null) {
                name = label;
                break;
            }
        }
        if (name == null) {
            name = place.labels().values().stream().findFirst().orElse(null); // labels are sorted by language: stable
        }
        name = TextRules.sanitizeLine(name, SnapshotPlace.MAX_LABEL);
        if (name == null) {
            return null;
        }
        // The internal kinds the ranking knows (provider-neutral meaning: a sight, a museum, a UNESCO listing).
        List<String> categories = new ArrayList<>();
        categories.add(place.kind() == SnapshotPlace.Kind.MUSEUM ? "entertainment.museum" : "tourism.sights");
        if (place.alsoLandmark()) {
            categories.add("tourism.sights"); // one place, eligible in both interests
        }
        if (place.unesco()) {
            categories.add("heritage.unesco");
        }
        Map<String, String> labels = place.labels();
        return new FoundPlace(name, place.latitude(), place.longitude(), place.qid(), ATTRIBUTION, categories, true, false,
                place.heritage(), PlaceSource.WIKIDATA, place.qid(), labels, place.sitelinks());
    }

    static double distance(double lat1, double lon1, double lat2, double lon2) {
        double p1 = Math.toRadians(lat1);
        double p2 = Math.toRadians(lat2);
        double dp = p2 - p1;
        double dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
    }
}
