package com.tripsync.planning;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.ItineraryStops.Known;
import com.tripsync.places.CandidateProperties;
import com.tripsync.places.CandidateProvider;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import com.tripsync.snapshot.LandmarkSnapshots;
import com.tripsync.places.CandidateProviderException;
import com.tripsync.planning.CandidateException.Code;
import com.tripsync.planning.DestinationRules.Centre;
import com.tripsync.planning.DestinationRules.Resolution;
import com.tripsync.trip.TripDestination;
import com.tripsync.trip.TripParticipation;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Real places for a trip's destination, to choose among: the first half of an AI suggestion, with no model involved.
 * Used by {@link ItinerarySuggestionService}. It writes nothing to the database, publishes no event and stores nothing.
 *
 * <p>One generation, for a member of the trip:
 * <ol>
 *   <li>The trip's destination and what its activities already contain are read, each in one short statement. No
 *       transaction exists from here on: the provider is called with none open.</li>
 *   <li>It is admitted (a few generations at once overall, one per user) and its WORST-CASE credits are reserved
 *       against the user's and everyone's share ({@link PlanningCredits}). Nothing waits or queues.</li>
 *   <li>The destination is resolved in the trip's country ({@link DestinationRules}), from memory when known,
 *       otherwise by one geocoding request; no clear answer ends the generation.</li>
 *   <li>One Places request per chosen interest, in order, each through the key's shared {@link GeoapifyGate} (it
 *       leaves a place to interactive search and waits a little when the rate is reached), each with the time the
 *       generation has left. One failure ends the generation: there is no partial answer.</li>
 *   <li>When landmarks or museums are chosen, the destination's stored Wikidata snapshot is read from OUR database (no
 *       provider, no network, nothing started) and its places join those pools. A snapshot that is missing, too old,
 *       invalid or for another place is not used: the provider's places stand alone and the set says its landmark
 *       coverage is {@code LIMITED}. No refresh is ever started from here.</li>
 *   <li>{@link CandidateRules} filters, deduplicates, ranks and balances. Fewer than twice the wanted suggestions is
 *       "not enough places" for {@link #retrieve}, whose caller chooses among them: never padded.
 *       {@link #retrieveAvailable} returns whatever there is, none included.</li>
 * </ol>
 *
 * <p>Bounds: at most {@code 1 + 5} provider requests; the generation deadline covers everything from the first wait;
 * credits are reserved before and reconciled after (unsent requests cost nothing, a request that may have been
 * charged keeps its credits, an answer is charged what it says even above the reservation). One log line per
 * generation, numbers and an outcome only: never the user, the trip, the destination or a place.
 */
@Service
public class CandidateService {

    private static final Logger log = LoggerFactory.getLogger(CandidateService.class);
    private static final long GATE_POLL_MILLIS = 25;

    private final CandidateProvider provider;
    private final ItineraryStops itinerary;
    private final TripParticipation participation;
    private final GeoapifyGate gate;
    private final CandidateProperties properties;
    private final PlanningCredits credits;
    private final DestinationCache cache;
    private final Semaphore generations;
    private final Set<UUID> usersBusy = ConcurrentHashMap.newKeySet();
    private final long gatePollMillis;
    private final LandmarkSnapshots snapshots;

    @org.springframework.beans.factory.annotation.Autowired
    CandidateService(CandidateProvider provider, ItineraryStops itinerary, TripParticipation participation,
            GeoapifyGate gate, CandidateProperties properties,
            org.springframework.beans.factory.ObjectProvider<LandmarkSnapshots> snapshots) {
        this(provider, itinerary, participation, gate, properties, Clock.systemUTC(), GATE_POLL_MILLIS,
                snapshots.getIfAvailable(() -> LandmarkSnapshots.NONE));
    }

    /** Without snapshots: the provider's places alone. */
    CandidateService(CandidateProvider provider, ItineraryStops itinerary, TripParticipation participation,
            GeoapifyGate gate, CandidateProperties properties) {
        this(provider, itinerary, participation, gate, properties, Clock.systemUTC(), GATE_POLL_MILLIS,
                LandmarkSnapshots.NONE);
    }

    /** Without snapshots: the provider's places alone. */
    CandidateService(CandidateProvider provider, ItineraryStops itinerary, TripParticipation participation,
            GeoapifyGate gate, CandidateProperties properties, Clock clock, long gatePollMillis) {
        this(provider, itinerary, participation, gate, properties, clock, gatePollMillis, LandmarkSnapshots.NONE);
    }

    CandidateService(CandidateProvider provider, ItineraryStops itinerary, TripParticipation participation,
            GeoapifyGate gate, CandidateProperties properties, Clock clock, long gatePollMillis,
            LandmarkSnapshots snapshots) {
        this.snapshots = Objects.requireNonNull(snapshots, "snapshots");
        this.provider = provider;
        this.itinerary = itinerary;
        this.participation = participation;
        this.gate = gate;
        this.properties = properties;
        this.credits = new PlanningCredits(properties.dailyBudget(), properties.perUserCreditsPerDay(), clock);
        this.cache = new DestinationCache(properties.destinationCacheEntries(), properties.destinationCacheTtl(), clock);
        this.generations = new Semaphore(properties.concurrentGenerations());
        this.gatePollMillis = gatePollMillis;
    }

    /** Whether candidates can be retrieved at all (switched on and a key): when not, nothing is spent. */
    public boolean available() {
        return provider.available();
    }

    /**
     * @param interests one to five
     * @param wanted how many suggestions will be made from the candidates: at least twice as many candidates are
     *     needed, and at most half of the configured maximum can be asked for
     * @throws CandidateException see {@link Code}
     * @throws RuntimeException the usual 404 when the user is not a member of the trip
     */
    public CandidateSet retrieve(UUID user, UUID tripId, Set<Interest> interests, int wanted) {
        return retrieve(user, tripId, interests, wanted, List.of());
    }

    /**
     * As above, with the reader's languages (first choice first) for the names of Wikidata places: the chain is these, then
     * the snapshot's local languages, then English.
     */
    public CandidateSet retrieve(UUID user, UUID tripId, Set<Interest> interests, int wanted, List<String> languages) {
        if (wanted < 1 || wanted > properties.maxCandidates() / 2) {
            throw new CandidateException(Code.INVALID_REQUEST);
        }
        return admit(user, tripId, interests, 2 * wanted, languages);
    }

    /**
     * Every candidate there is, however few, for a caller that offers fewer places rather than none. Same checks and
     * limits as {@link #retrieve}; never {@code NOT_ENOUGH_PLACES}.
     */
    public CandidateSet retrieveAvailable(UUID user, UUID tripId, Set<Interest> interests, List<String> languages) {
        return admit(user, tripId, interests, 0, languages);
    }

    private CandidateSet admit(UUID user, UUID tripId, Set<Interest> interests, int minimum, List<String> languages) {
        Objects.requireNonNull(user, "user");
        Objects.requireNonNull(tripId, "tripId");
        if (interests == null || interests.isEmpty() || interests.size() > CandidateProperties.MAX_INTERESTS
                || interests.stream().anyMatch(Objects::isNull)) {
            throw new CandidateException(Code.INVALID_REQUEST);
        }
        if (!provider.available()) {
            throw new CandidateException(Code.UNAVAILABLE);
        }
        Set<Interest> chosen = EnumSet.copyOf(interests);
        // Membership first, in one statement each; nothing is held after they return.
        TripDestination destination = participation.destinationForMember(user, tripId);
        List<Known> known = itinerary.known(user, tripId);

        if (!usersBusy.add(user)) {
            throw new CandidateException(Code.BUSY, 1);
        }
        boolean entered = false;
        try {
            if (!generations.tryAcquire()) {
                throw new CandidateException(Code.BUSY, 1);
            }
            entered = true;
            return generate(user, destination, known, chosen, minimum, List.copyOf(languages));
        } finally {
            if (entered) {
                generations.release();
            }
            usersBusy.remove(user);
        }
    }

    private CandidateSet generate(UUID user, TripDestination destination, List<Known> known, Set<Interest> chosen,
            int minimum, List<String> languages) {
        long started = System.nanoTime();
        List<Interest> interests = new ArrayList<>(chosen); // the order of the table
        String key = DestinationRules.key(destination.city(), destination.country())
                .orElseThrow(() -> new CandidateException(Code.DESTINATION_NOT_FOUND));
        Optional<Centre> cached = cache.get(key);
        int limit = properties.perInterestLimit(interests.size());
        int worst = properties.worstCaseCredits(interests.size(), cached.isPresent());

        PlanningCredits.Decision decision = credits.reserve(user, worst);
        if (decision.charge() == null) {
            PlanningCredits.Refusal refusal = decision.refusal();
            log.info("Candidates outcome={} interests={} reservedCredits={}",
                    refusal.everyone() ? "DAILY_LIMIT" : "USER_LIMIT", interests.size(), worst);
            throw new CandidateException(refusal.everyone() ? Code.DAILY_LIMIT : Code.USER_LIMIT,
                    refusal.retryAfterSeconds());
        }
        Run run = new Run(started + properties.generationDeadline().toNanos());
        String outcome = "UNEXPECTED";
        CandidateSet result = null;
        LandmarkCoverage coverage = LandmarkCoverage.LIMITED;
        String snapshotState = "NOT_USED";
        try {
            final Centre centre = cached.isPresent() ? cached.get() : resolve(run, destination, key);
            List<CandidateRules.Pool> pools = new ArrayList<>();
            for (Interest interest : interests) {
                PlacesAnswer answer = run.request(() -> provider.findPlaces(interest.categoriesAmong(chosen),
                        centre.latitude(), centre.longitude(), properties.radiusMeters(), limit, run.remaining()),
                        CandidateProperties.creditsFor(limit), reply -> CandidateProperties.creditsFor(reply.returned()));
                pools.add(new CandidateRules.Pool(interest, answer.places()));
            }
            // Landmarks and museums also from the destination's stored Wikidata snapshot: our own database, no provider,
            // no network, nothing started. Without a usable snapshot the provider's places stand alone and the set says so.
            coverage = LandmarkCoverage.NOT_APPLICABLE;
            if (chosen.contains(Interest.LANDMARKS) || chosen.contains(Interest.MUSEUMS)) {
                LandmarkSnapshots.Lookup lookup = lookupSnapshot(key, centre, languages);
                coverage = lookup.state() == LandmarkSnapshots.State.FRESH ? LandmarkCoverage.SNAPSHOT
                        : lookup.state() == LandmarkSnapshots.State.STALE ? LandmarkCoverage.STALE_SNAPSHOT
                        : LandmarkCoverage.LIMITED;
                snapshotState = lookup.state().name();
                if (lookup.usable()) {
                    pools = withSnapshot(pools, lookup.places());
                }
            }
            CandidateRules.Result rules = CandidateRules.select(pools, centre.latitude(), centre.longitude(),
                    properties.radiusMeters(), known, properties.maxCandidates(), RankingStrategy.DEFAULT,
                    destination.city());
            if (rules.set().candidates().size() < minimum) {
                outcome = "NOT_ENOUGH_PLACES";
                throw new CandidateException(Code.NOT_ENOUGH_PLACES);
            }
            outcome = "OK";
            result = rules.set().withCoverage(coverage);
            return result;
        } catch (CandidateException e) {
            if (outcome.equals("UNEXPECTED")) {
                outcome = e.code().name();
            }
            throw e;
        } finally {
            credits.settle(decision.charge(), run.spent);
            log.info("Candidates outcome={} interests={} requests={} reservedCredits={} chargedCredits={} millis={} "
                    + "candidates={} snapshot={}", outcome, interests.size(), run.sent, worst, run.spent,
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started),
                    result == null ? 0 : result.candidates().size(), snapshotState);
        }
    }

    /** Never throws: a snapshot that cannot be read is a snapshot that is not used. */
    private LandmarkSnapshots.Lookup lookupSnapshot(String key, Centre centre, List<String> languages) {
        try {
            LandmarkSnapshots.Lookup lookup = snapshots.find(key, centre.latitude(), centre.longitude(), languages);
            return lookup == null ? LandmarkSnapshots.Lookup.none(LandmarkSnapshots.State.UNAVAILABLE) : lookup;
        } catch (RuntimeException e) {
            log.warn("Destination snapshot unavailable: {}", e.getClass().getSimpleName());
            return LandmarkSnapshots.Lookup.none(LandmarkSnapshots.State.UNAVAILABLE);
        }
    }

    /**
     * The pools with the snapshot's places added: a landmark to the landmarks and a museum to the museums (when chosen).
     * A museum that is also a sight (a castle with a museum in it) goes to the landmarks when museums were not chosen, so
     * it is in exactly one pool and the balance between the interests is unchanged. The order of the places is the snapshot's (by QID), and the rules order everything totally afterwards.
     */
    private static List<CandidateRules.Pool> withSnapshot(List<CandidateRules.Pool> pools, List<FoundPlace> places) {
        List<CandidateRules.Pool> merged = new ArrayList<>();
        boolean museumsChosen = pools.stream().anyMatch(pool -> pool.interest() == Interest.MUSEUMS);
        for (CandidateRules.Pool pool : pools) {
            if (pool.interest() == Interest.LANDMARKS || pool.interest() == Interest.MUSEUMS) {
                boolean museums = pool.interest() == Interest.MUSEUMS;
                List<FoundPlace> all = new ArrayList<>(pool.places());
                places.stream().filter(place -> {
                    boolean museum = place.categories().contains("entertainment.museum");
                    return museums ? museum
                            : !museum || (!museumsChosen && place.categories().contains("tourism.sights"));
                }).forEach(all::add);
                merged.add(new CandidateRules.Pool(pool.interest(), all));
            } else {
                merged.add(pool);
            }
        }
        return merged;
    }

    private Centre resolve(Run run, TripDestination destination, String key) {
        List<CandidateProvider.DestinationMatch> matches = run.request(
                () -> provider.findDestination(destination.city(), destination.country(), run.remaining()), 1,
                found -> 1);
        Resolution resolution = DestinationRules.resolve(destination.city(), destination.country(), matches);
        if (resolution instanceof Resolution.Found found) {
            cache.put(key, found.centre());
            return found.centre();
        }
        throw new CandidateException(resolution instanceof Resolution.Ambiguous ? Code.DESTINATION_AMBIGUOUS
                : Code.DESTINATION_NOT_FOUND);
    }

    /** The requests of one generation: the deadline, the gate and what was sent and spent. */
    private final class Run {

        private final long until;
        private int sent;
        private int spent;

        private Run(long until) {
            this.until = until;
        }

        Duration remaining() {
            return Duration.ofNanos(Math.max(0, until - System.nanoTime()));
        }

        private interface Call<T> {
            T make();
        }

        private interface Cost<T> {
            int of(T answer);
        }

        /** One request through the gate. {@code reserved} is its credits if it fails after it may have been charged. */
        <T> T request(Call<T> call, int reserved, Cost<T> cost) {
            try (GeoapifyGate.Slot slot = slot()) {
                if (slot == null) {
                    // Nothing of this request was sent. With earlier ones sent the time has simply run out.
                    throw new CandidateException(sent == 0 ? Code.BUSY : Code.DEADLINE, sent == 0 ? 1 : 0);
                }
                if (remaining().isZero()) {
                    throw new CandidateException(Code.DEADLINE); // the time ran out while waiting: nothing is sent
                }
                sent++;
                try {
                    T answer = call.make();
                    // What the answer says it cost, at least one credit; more than reserved is possible.
                    spent += Math.max(1, cost.of(answer));
                    return answer;
                } catch (CandidateProviderException e) {
                    if (e.mayHaveBeenCharged()) {
                        spent += reserved;
                    } else {
                        sent--;
                    }
                    log.warn("Candidate provider failed: category={}", e.category());
                    throw new CandidateException(Code.PROVIDER_ERROR);
                } catch (RuntimeException e) {
                    if (!(e instanceof CandidateException)) {
                        spent += reserved; // unexpected after sending: assume it was charged
                    }
                    throw e;
                }
            }
        }

        /** Waits for the shared gate, leaving one of its places to place search; null when the time is up. */
        private GeoapifyGate.Slot slot() {
            while (until - System.nanoTime() > 0) {
                GeoapifyGate.Slot slot = gate.tryAcquire(1);
                if (slot != null) {
                    return slot;
                }
                try {
                    Thread.sleep(gatePollMillis);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return null;
                }
            }
            return null;
        }
    }

    PlanningCredits credits() {
        return credits;
    }

    DestinationCache cache() {
        return cache;
    }
}
