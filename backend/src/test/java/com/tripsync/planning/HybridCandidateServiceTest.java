package com.tripsync.planning;

import static com.tripsync.planning.CandidateTestData.CREDIT;
import static com.tripsync.planning.CandidateTestData.LAT;
import static com.tripsync.planning.CandidateTestData.LON;
import static com.tripsync.planning.CandidateTestData.place;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.PlaceSource;
import com.tripsync.places.CandidateProperties;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import com.tripsync.snapshot.LandmarkSnapshots;
import com.tripsync.snapshot.LandmarkSnapshots.Lookup;
import com.tripsync.snapshot.LandmarkSnapshots.State;
import com.tripsync.trip.TripDestination;
import com.tripsync.trip.TripParticipation;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

/** The hybrid pipeline of Phase 12.3C.1G with synthetic places and a fake snapshot reader: no network, no database. */
class HybridCandidateServiceTest {

    private static final UUID USER = UUID.fromString("12345678-0000-0000-0000-000000000001");
    private static final UUID TRIP = UUID.fromString("87654321-0000-0000-0000-000000000001");
    private static final String WIKIDATA_CREDIT = "Wikidata (CC0 1.0)";

    private final CandidateServiceTest.FakeProvider provider = new CandidateServiceTest.FakeProvider();
    private final ItineraryStops itinerary = mock(ItineraryStops.class);
    private final TripParticipation participation = mock(TripParticipation.class);
    private final List<String> lookups = new ArrayList<>();

    private CandidateService service(LandmarkSnapshots snapshots) {
        when(participation.destinationForMember(any(), any())).thenReturn(new TripDestination("Cidade Sintética", "PT"));
        when(itinerary.known(any(), any())).thenReturn(List.of());
        CandidateProperties properties = new CandidateProperties(true, "dummy-key-0000", null, null, null, null, null, null,
                null, null, null, null, null, null, null);
        return new CandidateService(provider, itinerary, participation, new GeoapifyGate(Clock.systemUTC(), 100, 100),
                properties, Clock.systemUTC(), 5, snapshots);
    }

    private LandmarkSnapshots snapshots(State state, List<FoundPlace> places) {
        return (key, lat, lon, languages) -> {
            lookups.add(key + "|" + languages);
            return new Lookup(state, places);
        };
    }

    /** A Wikidata landmark or museum as the reader makes it. */
    private static FoundPlace wikidata(String name, String qid, double meters, boolean museum, int sitelinks) {
        double lon = LON + meters / (111_320.0 * Math.cos(Math.toRadians(LAT)));
        return new FoundPlace(name, LAT, lon, qid, WIKIDATA_CREDIT, List.of(museum ? "entertainment.museum" : "tourism.sights"),
                true, false, false, PlaceSource.WIKIDATA, qid, Map.of("en", name), sitelinks);
    }

    private static List<FoundPlace> snapshotPlaces() {
        List<FoundPlace> places = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            places.add(wikidata("Sight number " + i, "Q" + (100 + i), 500 + i * 400, false, 10 + i * 5));
        }
        for (int i = 0; i < 4; i++) {
            places.add(wikidata("Museum number " + i, "Q" + (200 + i), 700 + i * 500, true, 20 + i * 3));
        }
        return places;
    }

    @Test
    void aPlaceOfTheTripIsNotOfferedUnderItsWikidataTwinWithAnotherName() {
        // The trip has the provider's place (its id, no Wikidata item); the snapshot knows it by another name.
        FoundPlace saved = CandidateTestData.place("Old Fort", "geo-fort", 300, "tourism.sights").withWikidataId("Q900");
        FoundPlace twin = wikidata("Castle of the Hill", "Q900", 900, false, 50);
        for (var known : List.of(new com.tripsync.itinerary.ItineraryStops.Known("Visit", "x", "geo-fort", null, null),
                new com.tripsync.itinerary.ItineraryStops.Known("Old Fort", null, null, saved.latitude(),
                        saved.longitude()))) {
            var result = CandidateRules.select(List.of(new CandidateRules.Pool(Interest.LANDMARKS,
                    List.of(saved, twin))), LAT, LON, 8_000, List.of(known), 20);

            assertThat(result.set().candidates()).isEmpty();
        }
    }

    @Test
    void aFreshSnapshotAddsWikidataLandmarksAndMuseumsWithoutAnyExtraProviderRequest() {
        CandidateService with = service(snapshots(State.FRESH, snapshotPlaces()));

        CandidateSet set = with.retrieve(USER, TRIP, Set.of(Interest.LANDMARKS, Interest.MUSEUMS, Interest.FOOD), 5,
                List.of("pt"));

        assertThat(set.landmarkCoverage()).isEqualTo(LandmarkCoverage.SNAPSHOT);
        // The provider was asked exactly as without snapshots: one geocoding and one Places request per interest.
        assertThat(provider.geocodes).hasSize(1);
        assertThat(provider.placeCalls).hasSize(3);
        assertThat(lookups).hasSize(1).first().asString().endsWith("|[pt]");
        List<Candidate> fromWikidata = set.candidates().stream().filter(c -> c.source() == PlaceSource.WIKIDATA).toList();
        assertThat(fromWikidata).isNotEmpty().allSatisfy(c -> {
            assertThat(c.placeId()).isEqualTo(c.wikidataId()).matches("Q[1-9][0-9]*");
            assertThat(c.attribution()).isEqualTo(WIKIDATA_CREDIT);
            assertThat(c.labels()).containsKey("en");
        });
        // A museum of the snapshot is offered under museums, a sight under landmarks, never the other way.
        assertThat(fromWikidata).allSatisfy(c -> assertThat(c.interest() == Interest.MUSEUMS)
                .isEqualTo(c.name().startsWith("Museum")));
        assertThat(set.candidates().stream().filter(c -> c.source() == PlaceSource.GEOAPIFY)).isNotEmpty();
        // The model is told what the coverage is.
        assertThat(set.modelInput()).contains("\"landmarkCoverage\":\"snapshot\"").doesNotContain("Q100");
    }

    /** A museum that is also a sight, as the reader makes it: one place, two eligible interests. */
    private static FoundPlace castleMuseum() {
        return new FoundPlace("Castle with a collection", LAT + 0.01, LON, "Q900", WIKIDATA_CREDIT,
                List.of("entertainment.museum", "tourism.sights"), true, false, false, PlaceSource.WIKIDATA, "Q900",
                Map.of("en", "Castle with a collection"), 80);
    }

    private List<Candidate> named(Set<Interest> interests, String name) {
        List<FoundPlace> places = new ArrayList<>(snapshotPlaces());
        places.add(castleMuseum());
        return service(snapshots(State.FRESH, places)).retrieve(USER, TRIP, interests, 5).candidates().stream()
                .filter(c -> c.name().equals(name)).toList();
    }

    @Test
    void aMuseumThatIsAlsoASightIsFoundByALandmarksOnlyRequestAndAPlainMuseumIsNot() {
        assertThat(named(Set.of(Interest.LANDMARKS), "Castle with a collection")).singleElement()
                .satisfies(c -> assertThat(c.interest()).isEqualTo(Interest.LANDMARKS))
                .satisfies(c -> assertThat(c.placeId()).isEqualTo("Q900"))
                .satisfies(c -> assertThat(c.source()).isEqualTo(PlaceSource.WIKIDATA));
        assertThat(named(Set.of(Interest.LANDMARKS), "Museum number 0")).isEmpty();
    }

    @Test
    void aMuseumThatIsAlsoASightStaysAMuseumWhenMuseumsAreAskedForAndAppearsOnce() {
        assertThat(named(Set.of(Interest.MUSEUMS), "Castle with a collection")).singleElement()
                .satisfies(c -> assertThat(c.interest()).isEqualTo(Interest.MUSEUMS));
        assertThat(named(Set.of(Interest.LANDMARKS, Interest.MUSEUMS), "Castle with a collection")).singleElement()
                .satisfies(c -> assertThat(c.interest()).isEqualTo(Interest.MUSEUMS));
        assertThat(named(Set.of(Interest.MUSEUMS), "Sight number 0")).isEmpty();
    }

    @Test
    void aStaleSnapshotIsUsedAndSaysSo() {
        CandidateSet set = service(snapshots(State.STALE, snapshotPlaces())).retrieve(USER, TRIP,
                Set.of(Interest.LANDMARKS), 5);

        assertThat(set.landmarkCoverage()).isEqualTo(LandmarkCoverage.STALE_SNAPSHOT);
        assertThat(set.candidates()).anyMatch(c -> c.source() == PlaceSource.WIKIDATA);
    }

    @ParameterizedTest
    @EnumSource(value = State.class, names = {"EXPIRED", "MISSING", "MISMATCH", "INVALID", "UNAVAILABLE"})
    void withoutAUsableSnapshotTheResultIsExactlyTheGeoapifyOnlyOneAndSaysLimited(State state) {
        Set<Interest> interests = Set.of(Interest.LANDMARKS, Interest.MUSEUMS);
        CandidateSet baseline = service(LandmarkSnapshots.NONE).retrieve(USER, TRIP, interests, 5);
        CandidateSet limited = service(snapshots(state, List.of())).retrieve(USER, TRIP, interests, 5);

        assertThat(limited.landmarkCoverage()).isEqualTo(LandmarkCoverage.LIMITED);
        assertThat(limited.candidates()).isEqualTo(baseline.candidates());
        assertThat(limited.candidates()).allSatisfy(c -> assertThat(c.source()).isEqualTo(PlaceSource.GEOAPIFY));
        assertThat(limited.modelInput()).contains("\"landmarkCoverage\":\"limited\"");
    }

    @Test
    void aSnapshotThatIsNotUsableIsNeverFilledWithPlacesEvenIfTheLookupCarriesSome() {
        // A reader that returned places with a state that is not usable must not make them candidates.
        CandidateSet set = service(snapshots(State.EXPIRED, snapshotPlaces())).retrieve(USER, TRIP,
                Set.of(Interest.LANDMARKS), 5);

        assertThat(set.candidates()).noneMatch(c -> c.source() == PlaceSource.WIKIDATA);
    }

    @Test
    void aReaderThatThrowsFallsBackToTheProvidersPlaces() {
        LandmarkSnapshots broken = (key, lat, lon, languages) -> {
            throw new IllegalStateException("database down: secret connection string");
        };

        CandidateSet set = service(broken).retrieve(USER, TRIP, Set.of(Interest.LANDMARKS), 5);

        assertThat(set.landmarkCoverage()).isEqualTo(LandmarkCoverage.LIMITED);
        assertThat(set.candidates()).isNotEmpty();
    }

    @Test
    void theSnapshotIsNotReadWhenNeitherLandmarksNorMuseumsAreChosen() {
        CandidateSet set = service(snapshots(State.FRESH, snapshotPlaces())).retrieve(USER, TRIP,
                EnumSet.of(Interest.FOOD, Interest.NIGHTLIFE), 5);

        assertThat(lookups).isEmpty();
        assertThat(set.landmarkCoverage()).isEqualTo(LandmarkCoverage.NOT_APPLICABLE);
    }

    @Test
    void theSameWikidataItemFromBothProvidersIsOneCandidateEvenWithDifferentNamesAndPositions() {
        // Geoapify says Q100 for a place 6 km from where the snapshot has it, under another name: only the QID can tell.
        provider.places = call -> {
            List<FoundPlace> found = new ArrayList<>();
            if (call.categories().contains("tourism.sights")) {
                found.add(place("Igreja Antiga", "geo-1", 6000, "tourism.sights").withWikidataId("Q100"));
                for (int i = 0; i < 20; i++) {
                    found.add(place("Lugar " + i, "geo-x" + i, 200 + i * 60, "tourism.sights"));
                }
            }
            return new PlacesAnswer(found, found.size());
        };

        CandidateSet set = service(snapshots(State.FRESH, snapshotPlaces())).retrieve(USER, TRIP,
                Set.of(Interest.LANDMARKS), 5);

        assertThat(set.candidates().stream().filter(c -> "Q100".equals(c.wikidataId()))).hasSize(1);
        assertThat(set.candidates().stream().map(Candidate::ref)).doesNotHaveDuplicates();
    }

    @Test
    void aWikidataItemTheTripAlreadyHasIsNotOfferedAgain() {
        when(participation.destinationForMember(any(), any())).thenReturn(new TripDestination("Cidade Sintética", "PT"));
        when(itinerary.known(any(), any())).thenReturn(List.of(new ItineraryStops.Known("Sight number 0", null, "Q100", null, null)));
        CandidateProperties properties = new CandidateProperties(true, "dummy-key-0000", null, null, null, null, null, null,
                null, null, null, null, null, null, null);
        CandidateService service = new CandidateService(provider, itinerary, participation,
                new GeoapifyGate(Clock.systemUTC(), 100, 100), properties, Clock.systemUTC(), 5,
                snapshots(State.FRESH, snapshotPlaces()));

        CandidateSet set = service.retrieve(USER, TRIP, Set.of(Interest.LANDMARKS), 5);

        assertThat(set.candidates()).noneMatch(c -> "Q100".equals(c.wikidataId()));
    }

    @Test
    void theResultIsTheSameWhateverTheOrderOfTheSnapshotPlaces() {
        List<FoundPlace> forward = snapshotPlaces();
        List<FoundPlace> backward = new ArrayList<>(forward);
        java.util.Collections.reverse(backward);

        CandidateSet a = service(snapshots(State.FRESH, forward)).retrieve(USER, TRIP, Set.of(Interest.LANDMARKS,
                Interest.MUSEUMS), 5);
        CandidateSet b = service(snapshots(State.FRESH, backward)).retrieve(USER, TRIP, Set.of(Interest.LANDMARKS,
                Interest.MUSEUMS), 5);

        assertThat(a.candidates()).isEqualTo(b.candidates());
    }

    @Test
    void creditsAreTheSameWithAndWithoutASnapshot() {
        service(LandmarkSnapshots.NONE).retrieve(USER, TRIP, Set.of(Interest.LANDMARKS, Interest.MUSEUMS), 5);
        int without = provider.requests();
        provider.geocodes.clear();
        provider.placeCalls.clear();

        service(snapshots(State.FRESH, snapshotPlaces())).retrieve(USER, TRIP, Set.of(Interest.LANDMARKS, Interest.MUSEUMS), 5);

        assertThat(provider.requests()).isEqualTo(without);
    }

    @Test
    void noUserRequestCodeCanReachWikidata() throws Exception {
        // Structure, not behaviour: the transport that talks to Wikidata is used only by the snapshot command.
        try (Stream<Path> files = Files.walk(Path.of("src/main/java"))) {
            List<Path> users = files.filter(p -> p.toString().endsWith(".java")).filter(p -> {
                try {
                    String text = Files.readString(p);
                    return text.contains("query-next.wikidata.org") || text.contains("WikidataTransport");
                } catch (java.io.IOException e) {
                    throw new java.io.UncheckedIOException(e);
                }
            }).toList();
            assertThat(users).allSatisfy(p -> assertThat(p.toString().replace('\\', '/')).contains("/com/tripsync/snapshot/"));
            assertThat(users.stream().map(p -> p.getFileName().toString()))
                    .containsExactlyInAnyOrder("WikidataTransport.java", "SnapshotRefresh.java", "SnapshotCli.java");
        }
        assertThat(CREDIT).isNotBlank();
    }
}
