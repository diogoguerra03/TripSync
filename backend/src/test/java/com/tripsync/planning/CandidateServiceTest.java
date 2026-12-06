package com.tripsync.planning;

import static com.tripsync.planning.CandidateTestData.LAT;
import static com.tripsync.planning.CandidateTestData.LON;
import static com.tripsync.planning.CandidateTestData.match;
import static com.tripsync.planning.CandidateTestData.place;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.ItineraryStops.Known;
import com.tripsync.places.CandidateProperties;
import com.tripsync.places.CandidateProvider;
import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.places.CandidateProviderException;
import com.tripsync.places.CandidateProviderException.Category;
import com.tripsync.planning.CandidateException.Code;
import com.tripsync.trip.TripDestination;
import com.tripsync.trip.TripParticipation;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * The orchestration of candidate retrieval around a fake provider: quotas, the gate, deadlines, failures. No HTTP, no
 * database; the fake counts every request it receives.
 */
@ExtendWith(OutputCaptureExtension.class)
class CandidateServiceTest {

    private static final UUID USER = UUID.fromString("12345678-0000-0000-0000-000000000001");
    private static final UUID OTHER = UUID.fromString("12345678-0000-0000-0000-000000000002");
    private static final UUID TRIP = UUID.fromString("87654321-0000-0000-0000-000000000001");
    private static final String CITY = "Cidade Sintética";

    private static final Set<Interest> FIVE = EnumSet.of(Interest.LANDMARKS, Interest.MUSEUMS, Interest.FOOD,
            Interest.NATURE, Interest.NIGHTLIFE);

    /** A provider that records what it is asked and answers from scripts. */
    static final class FakeProvider implements CandidateProvider {

        record PlacesCall(List<String> categories, double latitude, double longitude, int radius, int limit,
                Duration timeout) {
        }

        final List<String> geocodes = new CopyOnWriteArrayList<>();
        final List<PlacesCall> placeCalls = new CopyOnWriteArrayList<>();
        final List<Boolean> transactionOpen = new CopyOnWriteArrayList<>();
        volatile boolean available = true;
        volatile List<DestinationMatch> matches = List.of(match(CITY, "pt", "city", LAT, LON, .9));
        volatile Runnable beforeEach = () -> { };
        volatile Function<PlacesCall, PlacesAnswer> places = call -> answer(call, 20);
        volatile Function<PlacesCall, RuntimeException> failure = call -> null;
        volatile Category geocodeFailure;

        @Override
        public boolean available() {
            return available;
        }

        @Override
        public List<DestinationMatch> findDestination(String city, String countryCode, Duration timeout) {
            transactionOpen.add(TransactionSynchronizationManager.isActualTransactionActive());
            beforeEach.run();
            geocodes.add(city + "|" + countryCode);
            if (geocodeFailure != null) {
                throw new CandidateProviderException(geocodeFailure);
            }
            return matches;
        }

        @Override
        public PlacesAnswer findPlaces(List<String> categories, double latitude, double longitude, int radiusMeters,
                int limit, Duration timeout) {
            transactionOpen.add(TransactionSynchronizationManager.isActualTransactionActive());
            beforeEach.run();
            PlacesCall call = new PlacesCall(categories, latitude, longitude, radiusMeters, limit, timeout);
            placeCalls.add(call);
            RuntimeException failed = failure.apply(call);
            if (failed != null) {
                throw failed;
            }
            return places.apply(call);
        }

        int requests() {
            return geocodes.size() + placeCalls.size();
        }
    }

    /** {@code returned} distinct places of the first category of the call, near the centre. */
    static PlacesAnswer answer(FakeProvider.PlacesCall call, int returned) {
        List<FoundPlace> found = new ArrayList<>();
        String category = call.categories().get(0);
        for (int i = 0; i < returned; i++) {
            found.add(place("Lugar " + category + " " + i, category + i, 200 + i * 60, category));
        }
        return new PlacesAnswer(found, returned);
    }

    private final FakeProvider provider = new FakeProvider();
    private final ItineraryStops itinerary = mock(ItineraryStops.class);
    private final TripParticipation participation = mock(TripParticipation.class);
    private final List<ExecutorService> pools = new ArrayList<>();
    private GeoapifyGate gate = new GeoapifyGate(Clock.systemUTC(), 100, 100);
    private CandidateService service;

    private static CandidateProperties properties(Integer deadlineSeconds, Integer daily, Integer perUser,
            Integer concurrent) {
        return new CandidateProperties(true, "dummy-key-0000", null, null,
                deadlineSeconds == null ? null : Duration.ofSeconds(deadlineSeconds), null, null, null, null, null,
                daily, perUser, concurrent, null, null);
    }

    private CandidateService service(CandidateProperties properties) {
        when(participation.destinationForMember(any(), any())).thenReturn(new TripDestination(CITY, "PT"));
        when(itinerary.known(any(), any())).thenReturn(List.of());
        service = new CandidateService(provider, itinerary, participation, gate, properties, Clock.systemUTC(), 5);
        return service;
    }

    private CandidateService service() {
        return service(properties(null, null, null, null));
    }

    @AfterEach
    void stop() {
        pools.forEach(ExecutorService::shutdownNow);
    }

    private CandidateSet retrieve(Set<Interest> interests, int wanted) {
        return service.retrieve(USER, TRIP, interests, wanted);
    }

    private Code failure(Set<Interest> interests, int wanted) {
        return failure(USER, interests, wanted);
    }

    private Code failure(UUID user, Set<Interest> interests, int wanted) {
        return refusal(user, interests, wanted).code();
    }

    private CandidateException refusal(UUID user, Set<Interest> interests, int wanted) {
        try {
            service.retrieve(user, TRIP, interests, wanted);
        } catch (CandidateException e) {
            return e;
        }
        throw new AssertionError("expected a CandidateException");
    }

    // --- the happy path and what is sent ---

    @Test
    void oneGenerationIsOneGeocodingAndOnePlacesRequestPerInterestWithTheDocumentedParameters() {
        service();

        CandidateSet set = retrieve(Set.of(Interest.FOOD, Interest.LANDMARKS), 5);

        assertThat(provider.geocodes).containsExactly(CITY + "|PT");
        assertThat(provider.placeCalls).hasSize(2);
        // The order of the table, whatever the order of the request.
        assertThat(provider.placeCalls.get(0).categories()).isEqualTo(Interest.LANDMARKS.categories());
        assertThat(provider.placeCalls.get(1).categories()).isEqualTo(Interest.FOOD.categories());
        assertThat(provider.placeCalls).allSatisfy(call -> {
            assertThat(call.radius()).isEqualTo(8000);
            assertThat(call.limit()).isEqualTo(40);
            assertThat(call.latitude()).isEqualTo(LAT);
            assertThat(call.longitude()).isEqualTo(LON);
            assertThat(call.timeout()).isPositive().isLessThanOrEqualTo(Duration.ofSeconds(20));
        });
        assertThat(set.candidates()).hasSize(40);
        assertThat(set.countsByInterest()).containsEntry(Interest.LANDMARKS, 20).containsEntry(Interest.FOOD, 20);
        // 1 + 1 + 1: an answer of 20 places is one credit, though 40 were asked for.
        assertThat(service.credits().spent(USER)).isEqualTo(3);
    }

    @Test
    void theLimitPerInterestFallsWithTheNumberOfInterests() {
        service();

        retrieve(Set.of(Interest.LANDMARKS), 5);
        assertThat(provider.placeCalls).extracting(FakeProvider.PlacesCall::limit).containsExactly(40);
        provider.placeCalls.clear();
        retrieve(EnumSet.of(Interest.LANDMARKS, Interest.FOOD, Interest.NATURE), 5);
        assertThat(provider.placeCalls).extracting(FakeProvider.PlacesCall::limit).containsExactly(20, 20, 20);
        provider.placeCalls.clear();
        retrieve(FIVE, 5);
        assertThat(provider.placeCalls).hasSize(5).extracting(FakeProvider.PlacesCall::limit).containsOnly(20);
    }

    @Test
    void theMarketplaceIsAskedForOnlyOnceWhenFoodAndShoppingAreBothChosen() {
        service();

        retrieve(Set.of(Interest.FOOD, Interest.SHOPPING), 5);

        List<String> all = provider.placeCalls.stream().flatMap(c -> c.categories().stream()).toList();
        assertThat(all.stream().filter("commercial.marketplace"::equals)).hasSize(1);
    }

    @Test
    void theDestinationIsRememberedSoTheNextGenerationDoesNotSpendACreditOnIt() {
        service();

        retrieve(Set.of(Interest.LANDMARKS), 5);
        retrieve(Set.of(Interest.LANDMARKS), 5);

        assertThat(provider.geocodes).hasSize(1);
        assertThat(provider.placeCalls).hasSize(2);
        assertThat(service.credits().spent()).isEqualTo(1 + 1 + 1);
        assertThat(service.cache().size()).isEqualTo(1);
    }

    @Test
    void existingActivitiesOfTheTripAreNotSuggestedAgain() {
        service();
        provider.places = call -> new PlacesAnswer(List.of(place("Castelo Sintético", "c1", 300, "tourism.sights"),
                place("Torre Sintética", "t1", 400, "tourism.sights"),
                place("Ponte Sintética", "b1", 500, "tourism.sights")), 3);
        when(itinerary.known(any(), any()))
                .thenReturn(List.of(new Known("Visit", "Castelo Sintético", null, null, null)));

        CandidateSet set = retrieve(Set.of(Interest.LANDMARKS), 1);

        assertThat(set.candidates()).extracting(Candidate::name).containsExactly("Torre Sintética", "Ponte Sintética");
    }

    // --- refusals before anything is spent ---

    @Test
    void whenItIsSwitchedOffNothingIsReadReservedOrSent() {
        service();
        provider.available = false;

        assertThat(failure(Set.of(Interest.FOOD), 5)).isEqualTo(Code.UNAVAILABLE);

        verifyNoInteractions(participation, itinerary);
        assertThat(provider.requests()).isZero();
        assertThat(service.credits().spent()).isZero();
        assertThat(service.available()).isFalse();
    }

    @Test
    void aRequestThatIsNotAllowedStopsBeforeAnything() {
        service();
        List<Set<Interest>> notAllowed = new ArrayList<>();
        notAllowed.add(Set.of());
        notAllowed.add(null);
        notAllowed.add(EnumSet.allOf(Interest.class));
        notAllowed.add(Collections.singleton(null));

        for (Set<Interest> interests : notAllowed) {
            assertThat(failure(interests, 5)).as(String.valueOf(interests)).isEqualTo(Code.INVALID_REQUEST);
        }
        for (int wanted : new int[] {0, -1, 31, 1000}) {
            assertThat(failure(Set.of(Interest.FOOD), wanted)).as("wanted " + wanted).isEqualTo(Code.INVALID_REQUEST);
        }
        verifyNoInteractions(participation, itinerary);
        assertThat(provider.requests()).isZero();
        assertThat(retrieve(Set.of(Interest.FOOD), 10).candidates()).hasSize(20);
    }

    @Test
    void aNonMemberIsRefusedBeforeAnyCreditOrRequest() {
        service();
        RuntimeException notFound = new IllegalStateException("not a member");
        when(participation.destinationForMember(any(), any())).thenThrow(notFound);

        assertThatThrownBy(() -> retrieve(Set.of(Interest.FOOD), 5)).isSameAs(notFound);

        assertThat(provider.requests()).isZero();
        assertThat(service.credits().spent()).isZero();
    }

    // --- destination ---

    @Test
    void aDestinationThatIsNotFoundCostsTheGeocodingCreditAndIsNotRemembered() {
        service();
        provider.matches = List.of(match(CITY, "es", "city", 40, -3, .9), match("Outra", "pt", "city", 41, -8, .9));

        assertThat(failure(Set.of(Interest.FOOD), 5)).isEqualTo(Code.DESTINATION_NOT_FOUND);

        assertThat(provider.placeCalls).isEmpty();
        assertThat(service.credits().spent()).isEqualTo(1);
        assertThat(service.cache().size()).isZero();
    }

    @Test
    void anAmbiguousDestinationIsReportedAndNeverGuessed() {
        service();
        provider.matches = List.of(match(CITY, "pt", "city", 39.8, -8.6, .8), match(CITY, "pt", "city", 41.2, -8.2, .78));

        assertThat(failure(Set.of(Interest.FOOD), 5)).isEqualTo(Code.DESTINATION_AMBIGUOUS);

        assertThat(provider.placeCalls).isEmpty();
        assertThat(service.credits().spent()).isEqualTo(1);
    }

    // --- provider failures ---

    @Test
    void aFailingGeocodingEndsTheGenerationAndCostsItsCredit() {
        service();
        provider.geocodeFailure = Category.SERVER_ERROR;

        assertThat(failure(Set.of(Interest.FOOD, Interest.LANDMARKS), 5)).isEqualTo(Code.PROVIDER_ERROR);

        assertThat(provider.placeCalls).isEmpty();
        assertThat(service.credits().spent()).isEqualTo(1);
    }

    @Test
    void aFailingPlacesRequestEndsTheGenerationWithoutAPartialAnswerOrMoreRequests() {
        service();
        AtomicInteger count = new AtomicInteger();
        provider.failure = call -> count.incrementAndGet() == 2 ? new CandidateProviderException(Category.TIMEOUT) : null;

        assertThat(failure(EnumSet.of(Interest.LANDMARKS, Interest.FOOD, Interest.NATURE), 5))
                .isEqualTo(Code.PROVIDER_ERROR);

        assertThat(provider.placeCalls).hasSize(2); // the third was never sent
        // Geocoding 1, the first answer 1, and the failed request keeps its reservation (20 places: one credit).
        assertThat(service.credits().spent(USER)).isEqualTo(3);
        assertThat(service.credits().tracked()).isEqualTo(1);
    }

    @Test
    void aRequestThatNeverLeftTheApplicationCostsNothing() {
        service();
        provider.failure = call -> new CandidateProviderException(Category.CLIENT_SETUP);

        assertThat(failure(Set.of(Interest.FOOD), 5)).isEqualTo(Code.PROVIDER_ERROR);

        assertThat(service.credits().spent()).isEqualTo(1); // only the geocoding
    }

    @Test
    void theProviderTurningUsAwayStopsAtOnceWithoutARetry() {
        service();
        provider.failure = call -> new CandidateProviderException(Category.RATE_LIMITED);

        assertThat(failure(EnumSet.of(Interest.LANDMARKS, Interest.FOOD), 5)).isEqualTo(Code.PROVIDER_ERROR);

        assertThat(provider.placeCalls).hasSize(1);
        assertThat(provider.requests()).isEqualTo(2);
    }

    @Test
    void anUnexpectedErrorStillSettlesWhatWasSpentAndFreesTheSlots() {
        service();
        provider.failure = call -> new IllegalStateException("boom");

        assertThatThrownBy(() -> retrieve(Set.of(Interest.FOOD), 5)).isInstanceOf(IllegalStateException.class);

        // The geocoding was answered; the reservation was settled, not left behind, and the slots are free.
        assertThat(service.credits().spent()).isGreaterThanOrEqualTo(1);
        assertThat(gate.inFlight()).isZero();
        provider.failure = call -> null;
        assertThat(retrieve(Set.of(Interest.FOOD), 5).candidates()).isNotEmpty();
    }

    @Test
    void anUnexpectedErrorOnTheVeryFirstRequestStillKeepsItsCreditAsSpent() {
        service();
        provider.failure = call -> new IllegalStateException("boom");
        long before = service.credits().spent();

        assertThatThrownBy(() -> retrieve(Set.of(Interest.FOOD), 5)).isInstanceOf(IllegalStateException.class);

        assertThat(service.credits().spent()).isGreaterThan(before);
    }

    // --- results ---

    @Test
    void tooFewPlacesIsNotEnoughPlacesNeverPaddedAndCostsWhatWasSpent() {
        service();
        provider.places = call -> answer(call, 3);

        assertThat(failure(Set.of(Interest.LANDMARKS), 5)).isEqualTo(Code.NOT_ENOUGH_PLACES);
        assertThat(service.credits().spent()).isEqualTo(2);
        assertThat(retrieve(Set.of(Interest.LANDMARKS), 1).candidates()).hasSize(3);
    }

    @Test
    void anAnswerWithoutAnyUsablePlaceIsNotEnoughPlaces() {
        service();
        provider.places = call -> new PlacesAnswer(List.of(), 40);

        assertThat(failure(Set.of(Interest.LANDMARKS), 1)).isEqualTo(Code.NOT_ENOUGH_PLACES);
        // The provider said 40 places came back: two credits, and one more for the geocoding.
        assertThat(service.credits().spent()).isEqualTo(3);
    }

    @Test
    void whatTheProviderChargesAboveTheReservationIsKept() {
        service();
        provider.places = call -> new PlacesAnswer(answer(call, 20).places(), 200);

        retrieve(Set.of(Interest.LANDMARKS), 5);

        // 200 places are 10 credits where at most 2 were reserved.
        assertThat(service.credits().spent(USER)).isEqualTo(1 + 10);
    }

    @Test
    void anEmptyAnswerStillCostsOneCredit() {
        service();
        provider.places = call -> new PlacesAnswer(List.of(), 0);

        assertThat(failure(Set.of(Interest.LANDMARKS), 1)).isEqualTo(Code.NOT_ENOUGH_PLACES);
        assertThat(service.credits().spent()).isEqualTo(2);
    }

    // --- quotas ---

    @Test
    void aUserHasAShareOfTheDayAndOthersAreNotAffected() {
        service();

        for (int i = 0; i < 5; i++) {
            retrieve(FIVE, 5);
        }
        // The first generation costs 6, the four that follow know the destination: 5 each.
        long spent = service.credits().spent(USER);
        assertThat(spent).isEqualTo(6 + 4 * 5);

        // 26 + 5 = 31 is over the 30 of a user: refused with the wait, and nothing is sent for it.
        int before = provider.requests();
        CandidateException refused = refusal(USER, FIVE, 5);
        assertThat(refused.code()).isEqualTo(Code.USER_LIMIT);
        assertThat(refused.retryAfterSeconds()).isBetween(1L, 86_400L);
        assertThat(provider.requests()).isEqualTo(before);
        assertThat(service.credits().spent(USER)).isEqualTo(spent);

        assertThat(service.retrieve(OTHER, TRIP, FIVE, 5).candidates()).isNotEmpty();
    }

    @Test
    void everyoneTogetherHasAShareOfTheDay() {
        service(properties(null, 6, 6, null));

        retrieve(FIVE, 5); // 6 credits: the whole share

        CandidateException refused = refusal(OTHER, FIVE, 5);
        assertThat(refused.code()).isEqualTo(Code.DAILY_LIMIT);
        assertThat(refused.retryAfterSeconds()).isPositive();
        assertThat(provider.requests()).isEqualTo(6);
    }

    @Test
    void theWorstCaseIsReservedBeforeTheFirstRequestSoALimitCannotBeCrossedMidWay() {
        service(properties(null, 6, 6, null));
        AtomicInteger checked = new AtomicInteger();
        provider.beforeEach = () -> {
            assertThat(service.credits().spent()).as("reserved while in flight").isEqualTo(6);
            checked.incrementAndGet();
        };

        retrieve(FIVE, 5);

        assertThat(checked.get()).isEqualTo(6);
    }

    @Test
    void noCreditIsKeptForAGenerationThatNeverStarted() {
        service();
        provider.available = false;
        failure(Set.of(Interest.FOOD), 5);

        assertThat(service.credits().tracked()).isZero();
    }

    // --- concurrency ---

    @Test
    void aUserHasOneGenerationAtATimeAndEveryoneHasAFewAtOnce() throws Exception {
        service(properties(null, null, null, 2));
        CountDownLatch inside = new CountDownLatch(2);
        CountDownLatch release = new CountDownLatch(1);
        provider.beforeEach = () -> {
            inside.countDown();
            try {
                release.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        };
        ExecutorService pool = Executors.newCachedThreadPool();
        pools.add(pool);
        UUID third = UUID.randomUUID();

        Future<CandidateSet> first = pool.submit(() -> service.retrieve(USER, TRIP, Set.of(Interest.FOOD), 5));
        Future<CandidateSet> second = pool.submit(() -> service.retrieve(OTHER, TRIP, Set.of(Interest.FOOD), 5));
        assertThat(inside.await(5, TimeUnit.SECONDS)).isTrue();

        // The same user again, and a third user over the limit of two: busy at once, spending nothing.
        assertThat(failure(USER, Set.of(Interest.FOOD), 5)).isEqualTo(Code.BUSY);
        assertThat(failure(third, Set.of(Interest.FOOD), 5)).isEqualTo(Code.BUSY);
        assertThat(service.credits().spent()).isEqualTo(2 * 3);

        release.countDown();
        assertThat(first.get(10, TimeUnit.SECONDS).candidates()).isNotEmpty();
        assertThat(second.get(10, TimeUnit.SECONDS).candidates()).isNotEmpty();
        // Both are released: the same user and a third one can go on.
        provider.beforeEach = () -> { };
        assertThat(retrieve(Set.of(Interest.FOOD), 5).candidates()).isNotEmpty();
        assertThat(service.retrieve(third, TRIP, Set.of(Interest.FOOD), 5).candidates()).isNotEmpty();
    }

    @Test
    void concurrentGenerationsNeverReserveMoreThanTheLimitsAllow() throws Exception {
        // 40 credits for everyone; 3 interests are 4 credits in the worst case.
        service(properties(null, 40, 40, 20));
        ExecutorService pool = Executors.newFixedThreadPool(16);
        pools.add(pool);
        List<Future<?>> done = new ArrayList<>();
        CountDownLatch go = new CountDownLatch(1);
        AtomicInteger accepted = new AtomicInteger();
        AtomicInteger refused = new AtomicInteger();
        for (int i = 0; i < 40; i++) {
            UUID user = UUID.randomUUID();
            done.add(pool.submit(() -> {
                go.await();
                try {
                    service.retrieve(user, TRIP, EnumSet.of(Interest.LANDMARKS, Interest.FOOD, Interest.NATURE), 5);
                    accepted.incrementAndGet();
                } catch (CandidateException e) {
                    assertThat(e.code()).isIn(Code.DAILY_LIMIT, Code.BUSY);
                    refused.incrementAndGet();
                }
                return null;
            }));
        }
        go.countDown();
        for (Future<?> future : done) {
            future.get(30, TimeUnit.SECONDS);
        }

        assertThat(accepted.get() + refused.get()).isEqualTo(40);
        assertThat(accepted.get()).isGreaterThan(0);
        assertThat(service.credits().spent()).isLessThanOrEqualTo(40);
        assertThat(provider.requests()).isLessThanOrEqualTo(40);
        assertThat(gate.inFlight()).isZero();
    }

    // --- the gate and the deadline ---

    @Test
    void theSharedGateKeepsAPlaceForInteractiveSearchAndSpacesTheRequests() {
        // Two requests a second, one of them kept for search: one request a second for planning.
        gate = new GeoapifyGate(Clock.systemUTC(), 2, 4);
        service(properties(5, null, null, null));

        long started = System.nanoTime();
        CandidateSet set = retrieve(EnumSet.of(Interest.LANDMARKS, Interest.FOOD), 5);
        Duration took = Duration.ofNanos(System.nanoTime() - started);

        assertThat(set.candidates()).isNotEmpty();
        assertThat(provider.requests()).isEqualTo(3);
        // Three requests at one a second: the second and the third had to wait for the window.
        assertThat(took).isGreaterThan(Duration.ofMillis(1500)).isLessThan(Duration.ofSeconds(5));
        assertThat(gate.inFlight()).isZero();
    }

    @Test
    void theDeadlineEndsAGenerationThatCannotGetThroughTheGateAndNothingMoreIsSent() {
        gate = new GeoapifyGate(Clock.systemUTC(), 2, 4); // one request a second for planning
        service(properties(1, null, null, null));

        long started = System.nanoTime();
        assertThat(failure(EnumSet.of(Interest.LANDMARKS, Interest.FOOD, Interest.NATURE), 5)).isEqualTo(Code.DEADLINE);
        Duration took = Duration.ofNanos(System.nanoTime() - started);

        assertThat(took).isLessThan(Duration.ofMillis(2500));
        assertThat(provider.requests()).isLessThan(4);
        // Only what was sent is spent; the rest of the worst case that was reserved is given back.
        assertThat(service.credits().spent()).isEqualTo(provider.requests());
        assertThat(gate.inFlight()).isZero();
    }

    @Test
    void aGateThatStaysFullMakesTheGenerationBusyAfterTheDeadlineWithNothingSpent() {
        gate = new GeoapifyGate(Clock.systemUTC(), 100, 2);
        service(properties(1, null, null, null));

        try (GeoapifyGate.Slot held = gate.tryAcquire(0)) { // search holds the place planning may not take
            assertThat(held).isNotNull();
            GeoapifyGate.Slot other = gate.tryAcquire(0);
            long started = System.nanoTime();
            assertThat(failure(Set.of(Interest.FOOD), 5)).isEqualTo(Code.BUSY);
            assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofMillis(2500));
            other.close();
        }

        assertThat(provider.requests()).isZero();
        assertThat(service.credits().spent()).isZero();
        assertThat(service.credits().tracked()).isZero();
    }

    @Test
    void theRemainingTimeIsWhatEachRequestIsGiven() {
        service();
        provider.beforeEach = () -> {
            try {
                Thread.sleep(300);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        };

        retrieve(Set.of(Interest.LANDMARKS, Interest.FOOD), 5);

        List<Duration> timeouts = provider.placeCalls.stream().map(FakeProvider.PlacesCall::timeout).toList();
        assertThat(timeouts.get(1)).isLessThan(timeouts.get(0));
        assertThat(timeouts.get(0)).isLessThan(Duration.ofSeconds(20));
    }

    // --- boundaries ---

    @Test
    void noTransactionIsOpenDuringAnyProviderCall() {
        service();

        retrieve(Set.of(Interest.LANDMARKS, Interest.FOOD), 5);

        assertThat(provider.transactionOpen).hasSize(3).containsOnly(false);
        assertThat(CandidateService.class.isAnnotationPresent(Transactional.class)).isFalse();
        for (var method : CandidateService.class.getDeclaredMethods()) {
            assertThat(method.isAnnotationPresent(Transactional.class)).as(method.getName()).isFalse();
        }
    }

    @Test
    void onlyReadsOfTheTripHappen() {
        service();

        retrieve(Set.of(Interest.LANDMARKS), 5);

        verify(participation).destinationForMember(USER, TRIP);
        verify(itinerary).known(USER, TRIP);
        verifyNoMoreInteractions(participation, itinerary);
    }

    @Test
    void theLogHasOutcomesAndNumbersOnlyNeverTheUserTheTripThePlacesOrTheDestination(CapturedOutput output) {
        service();
        provider.places = call -> new PlacesAnswer(
                List.of(place("Nome Secreto Único", "id-secreto", 100, "tourism.sights"),
                        place("Outro Nome Secreto", "id-secreto-2", 200, "tourism.sights")), 2);

        failure(Set.of(Interest.LANDMARKS), 5); // not enough places: a log line
        retrieve(Set.of(Interest.LANDMARKS), 1);
        provider.failure = call -> new CandidateProviderException(Category.TIMEOUT);
        failure(Set.of(Interest.LANDMARKS), 5);

        assertThat(output.getAll()).contains("Candidates outcome=NOT_ENOUGH_PLACES").contains("Candidates outcome=OK")
                .contains("category=TIMEOUT");
        assertThat(output.getAll()).doesNotContain(USER.toString(), TRIP.toString(), CITY, "Nome Secreto",
                "id-secreto", "dummy-key-0000", "38.7");
    }

    @Test
    void anUnconfiguredProviderIsNeverAvailable() {
        CandidateProvider none = new CandidateProvider() {
            @Override
            public boolean available() {
                return false;
            }

            @Override
            public List<DestinationMatch> findDestination(String city, String countryCode, Duration timeout) {
                throw new AssertionError("must not be called");
            }

            @Override
            public PlacesAnswer findPlaces(List<String> categories, double latitude, double longitude,
                    int radiusMeters, int limit, Duration timeout) {
                throw new AssertionError("must not be called");
            }
        };
        CandidateService unavailable = new CandidateService(none, itinerary, participation, gate,
                properties(null, null, null, null));

        assertThatThrownBy(() -> unavailable.retrieve(USER, TRIP, Set.of(Interest.FOOD), 5))
                .isInstanceOfSatisfying(CandidateException.class, e -> assertThat(e.code()).isEqualTo(Code.UNAVAILABLE));
    }
}
