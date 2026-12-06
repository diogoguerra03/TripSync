package com.tripsync.planning;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.ItineraryStops.Known;
import com.tripsync.places.CandidateProperties;
import com.tripsync.places.CandidateProvider;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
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
 * No endpoint uses it yet. It writes nothing to the database, publishes no event and stores nothing.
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
 *   <li>{@link CandidateRules} filters, deduplicates, ranks and balances. Fewer than twice the wanted suggestions is
 *       "not enough places": never padded.</li>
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

    @org.springframework.beans.factory.annotation.Autowired
    CandidateService(CandidateProvider provider, ItineraryStops itinerary, TripParticipation participation,
            GeoapifyGate gate, CandidateProperties properties) {
        this(provider, itinerary, participation, gate, properties, Clock.systemUTC(), GATE_POLL_MILLIS);
    }

    CandidateService(CandidateProvider provider, ItineraryStops itinerary, TripParticipation participation,
            GeoapifyGate gate, CandidateProperties properties, Clock clock, long gatePollMillis) {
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
        Objects.requireNonNull(user, "user");
        Objects.requireNonNull(tripId, "tripId");
        if (interests == null || interests.isEmpty() || interests.size() > CandidateProperties.MAX_INTERESTS
                || interests.stream().anyMatch(Objects::isNull) || wanted < 1 || wanted > properties.maxCandidates() / 2) {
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
            return generate(user, destination, known, chosen, wanted);
        } finally {
            if (entered) {
                generations.release();
            }
            usersBusy.remove(user);
        }
    }

    private CandidateSet generate(UUID user, TripDestination destination, List<Known> known, Set<Interest> chosen,
            int wanted) {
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
        try {
            final Centre centre = cached.isPresent() ? cached.get() : resolve(run, destination, key);
            List<CandidateRules.Pool> pools = new ArrayList<>();
            for (Interest interest : interests) {
                PlacesAnswer answer = run.request(() -> provider.findPlaces(interest.categoriesAmong(chosen),
                        centre.latitude(), centre.longitude(), properties.radiusMeters(), limit, run.remaining()),
                        CandidateProperties.creditsFor(limit), reply -> CandidateProperties.creditsFor(reply.returned()));
                pools.add(new CandidateRules.Pool(interest, answer.places()));
            }
            CandidateRules.Result rules = CandidateRules.select(pools, centre.latitude(), centre.longitude(),
                    properties.radiusMeters(), known, properties.maxCandidates());
            if (rules.set().candidates().size() < 2 * wanted) {
                outcome = "NOT_ENOUGH_PLACES";
                throw new CandidateException(Code.NOT_ENOUGH_PLACES);
            }
            outcome = "OK";
            result = rules.set();
            return result;
        } catch (CandidateException e) {
            if (outcome.equals("UNEXPECTED")) {
                outcome = e.code().name();
            }
            throw e;
        } finally {
            credits.settle(decision.charge(), run.spent);
            log.info("Candidates outcome={} interests={} requests={} reservedCredits={} chargedCredits={} millis={} "
                    + "candidates={}", outcome, interests.size(), run.sent, worst, run.spent,
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started),
                    result == null ? 0 : result.candidates().size());
        }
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
