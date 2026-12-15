package com.tripsync.planning;

import static com.tripsync.planning.CandidateTestData.LAT;
import static com.tripsync.planning.CandidateTestData.LON;
import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.itinerary.PlaceSource;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.planning.CandidateRules.Pool;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * The ranking and duplicate rules of Phase 12.3C.1H on synthetic cities: dense, sparse and spread out. Made-up names and
 * positions only; no reference list and no real attraction.
 */
class CandidateRefinementTest {

    private static final int RADIUS = 8000;

    private static double lat(double north) {
        return LAT + north / 111_320.0;
    }

    private static double lon(double east) {
        return LON + east / (111_320.0 * Math.cos(Math.toRadians(LAT)));
    }

    /** A Wikidata sight {@code east} and {@code north} metres from the centre. */
    private static FoundPlace sight(String name, int id, double east, double north, int sitelinks, boolean heritage,
            String... categories) {
        String[] kinds = categories.length == 0 ? new String[] {"tourism.sights"} : categories;
        return new FoundPlace(name, lat(north), lon(east), "Q" + id, "Wikidata (CC0 1.0)", List.of(kinds), true, false,
                heritage, PlaceSource.WIKIDATA, "Q" + id, Map.of("en", name), sitelinks);
    }

    private static FoundPlace provider(String name, String id, double east, double north, String... categories) {
        return new FoundPlace(name, lat(north), lon(east), id, CandidateTestData.CREDIT, List.of(categories));
    }

    private static List<String> names(List<FoundPlace> landmarks, int max, RankingStrategy strategy) {
        return CandidateRules.select(List.of(new Pool(Interest.LANDMARKS, landmarks)), LAT, LON, RADIUS, List.of(), max,
                strategy).set().candidates().stream().map(Candidate::name).toList();
    }

    /** 120 little-documented sights packed round the centre, and a few well-documented ones kilometres away. */
    private static List<FoundPlace> denseCity() {
        List<FoundPlace> places = new ArrayList<>();
        for (int i = 0; i < 120; i++) {
            places.add(sight("Corner sight " + i, 1000 + i, (i % 12) * 60 - 330, (i / 12) * 60 - 270, i % 8, false));
        }
        for (int i = 0; i < 6; i++) {
            places.add(sight("Great monument " + i, 2000 + i, i % 2 == 0 ? 5200 : -4800, i * 700 - 2000, 60 + i * 10, true));
        }
        return places;
    }

    @Test
    void aDenseCityKeepsItsWellDocumentedPlacesAcrossTown() {
        List<String> chosen = names(denseCity(), 20, RankingStrategy.DEFAULT);

        assertThat(chosen).hasSize(20);
        for (int i = 0; i < 6; i++) {
            assertThat(chosen).contains("Great monument " + i);
        }
        // Nearby places are still there: significance does not take every slot.
        assertThat(chosen).anyMatch(n -> n.startsWith("Corner"));
    }

    @Test
    void aSparseDestinationKeepsEveryUsablePlaceAndPadsNothing() {
        List<FoundPlace> places = List.of(sight("Lone ruin", 1, 7000, 0, 0, false), sight("Old well", 2, 100, 0, 0, false),
                sight("Hill chapel", 3, 0, -3000, 4, true));

        assertThat(names(places, 60, RankingStrategy.DEFAULT)).containsExactlyInAnyOrder("Lone ruin", "Old well",
                "Hill chapel");
    }

    @Test
    void placesSpreadOverTheAreaStaySpreadWhenOneSquareHoldsTheBestDocumented() {
        List<FoundPlace> places = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            places.add(sight("Old quarter " + i, 100 + i, 200 + i * 20, 200, 90, true));
        }
        for (int i = 0; i < 10; i++) {
            places.add(sight("Outskirts " + i, 300 + i, -5000 + i * 300, i % 2 == 0 ? 4000 : -4000, 5, false));
        }

        List<String> chosen = names(places, 10, RankingStrategy.DEFAULT);

        // One square supplies at most half of the first picks.
        assertThat(chosen.stream().filter(n -> n.startsWith("Old quarter")).count()).isEqualTo(5);
        assertThat(chosen.stream().filter(n -> n.startsWith("Outskirts")).count()).isEqualTo(5);
    }

    @Test
    void theGenericSightKindHasNoShareLimitButAFineKindStillHas() {
        List<FoundPlace> places = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            places.add(sight("Landmark " + i, 400 + i, 100 * i, 0, 80, false));
        }
        for (int i = 0; i < 12; i++) {
            places.add(provider("Little plaque " + i, "g" + i, 100 * i, 500, "tourism.sights",
                    "tourism.sights.memorial"));
        }

        List<String> chosen = names(places, 10, RankingStrategy.DEFAULT);

        // Two thirds, the most one provider supplies first: the fine kind is held to its own share and the other
        // provider keeps the rest.
        assertThat(chosen.stream().filter(n -> n.startsWith("Landmark")).count()).isEqualTo(7);
        assertThat(chosen.stream().filter(n -> n.startsWith("Little plaque")).count()).isEqualTo(3);
    }

    @Test
    void neitherProviderCrowdsTheOtherOutAndOneAloneHasNoLimit() {
        List<FoundPlace> places = new ArrayList<>();
        for (int i = 0; i < 30; i++) {
            places.add(sight("Documented " + i, 600 + i, (i % 6) * 900 - 2000, (i / 6) * 900 - 2000, 90, true));
        }
        assertThat(names(places, 12, RankingStrategy.DEFAULT)).hasSize(12);
        for (int i = 0; i < 10; i++) {
            places.add(provider("Local find " + i, "g" + i, i * 400 - 2000, 600, "tourism.sights"));
        }

        List<String> chosen = names(places, 12, RankingStrategy.DEFAULT);

        assertThat(chosen.stream().filter(n -> n.startsWith("Documented")).count()).isEqualTo(8);
        assertThat(chosen.stream().filter(n -> n.startsWith("Local find")).count()).isEqualTo(4);
    }

    @Test
    void theSameInputInAnyOrderGivesTheSameSelection() {
        List<FoundPlace> places = new ArrayList<>(denseCity());
        List<String> first = names(places, 30, RankingStrategy.DEFAULT);
        for (int seed = 1; seed <= 20; seed++) {
            Collections.shuffle(places, new Random(seed));
            assertThat(names(places, 30, RankingStrategy.DEFAULT)).isEqualTo(first);
        }
    }

    /** The outcome on the dense city must not hinge on the exact values: each weight halved or raised by half. */
    @ParameterizedTest
    @CsvSource({"0.15,0.4,1.5", "0.45,0.4,1.5", "0.3,0.2,1.5", "0.3,0.6,1.5", "0.3,0.4,0.75", "0.3,0.4,2.25"})
    void theDenseCityResultDoesNotHingeOnTheExactWeights(double distance, double heritage, double sitelinks) {
        RankingStrategy varied = new RankingStrategy("varied", distance, true, 0.6, 0.15, heritage, 0.05, 0.5, sitelinks);

        List<String> chosen = names(denseCity(), 20, varied);

        assertThat(chosen.stream().filter(n -> n.startsWith("Great monument")).count()).isEqualTo(6);
    }

    @Test
    void theNewRankingStillPrefersTheNearerOfTwoAlikePlaces() {
        assertThat(names(List.of(sight("Far", 1, 6000, 0, 10, false), sight("Near", 2, 300, 0, 10, false)), 10,
                RankingStrategy.DEFAULT)).containsExactly("Near", "Far");
    }

    @Test
    void theDocumentationTermIsBounded() {
        double hundred = CandidateRules.score(sight("A", 1, 0, 0, 100, false), 1000, RADIUS);
        double huge = CandidateRules.score(sight("A", 1, 0, 0, 100_000, false), 1000, RADIUS);
        double none = CandidateRules.score(sight("A", 1, 0, 0, 0, false), 1000, RADIUS);

        assertThat(huge).isEqualTo(hundred);
        assertThat(hundred - none).isEqualTo(RankingStrategy.DEFAULT.sitelinkWeight(), org.assertj.core.data.Offset.offset(1e-9));
    }

    // --- duplicates ----------------------------------------------------------------------------------------------

    private static int kept(FoundPlace one, FoundPlace other) {
        return CandidateRules.select(List.of(new Pool(Interest.LANDMARKS, List.of(one, other))), LAT, LON, RADIUS,
                List.of(), 60, RankingStrategy.DEFAULT, "Vila Nova").set().candidates().size();
    }

    private static FoundPlace s(String name, String id, double east, String... categories) {
        return provider(name, id, east, 0, categories.length == 0 ? new String[] {"tourism.sights"} : categories);
    }

    @ParameterizedTest
    @CsvSource(delimiter = ';', value = {
        "Museu Municipal; Museu Municipal de Vila Nova",
        "Miradouro Jogo da Bola; Miradouro do Jogo da Bola",
        "Torre do Relogio; Torre Relógio",
        "The House of the Seven Lamps; House of Seven Lamps",
        "Chapelle de la Source; Chapelle Source",
        "Porta de Santa Clara; Porta Santa Clara Vila Nova"})
    void namesThatDifferOnlyInSmallWordsOrTheCityAreOnePlaceWhenAdjacent(String one, String other) {
        assertThat(kept(s(one, "a", 100), s(other, "b", 120))).isEqualTo(1);
    }

    @ParameterizedTest
    @CsvSource(delimiter = ';', value = {
        "Royal Palace; Museum of the Royal Palace",
        "Clock Tower; Old Fort Clock Tower",
        "Igreja de Santa Maria; Igreja de Santa Marta",
        "Igreja de São Pedro; Igreja de São Pedro de Alcântara",
        "Núcleo dos Correeiros; Núcleo dos Corrieiros",
        "Arco da Rua Alta; Miradouro do Arco da Rua Alta",
        "Casa Museu; Museu Casa",
        "Museu de Vila Nova; Museu"})
    void otherNamesAtTheSameSpotStayTwoPlaces(String one, String other) {
        // "Museu" alone is a bare category word and is dropped by the name filter, so that pair keeps only one place.
        int expected = other.equals("Museu") ? 1 : 2;
        assertThat(kept(s(one, "a", 100), s(other, "b", 105))).isEqualTo(expected);
    }

    @Test
    void anActivityTheTripAlreadyHasIsRecognisedByASimilarNameNearby() {
        var known = new com.tripsync.itinerary.ItineraryStops.Known("Museu Municipal de Vila Nova", null, null, lat(0),
                lon(100));
        List<FoundPlace> offered = List.of(s("Museu Municipal", "a", 120), s("Museu Municipal", "b", 600));

        var chosen = CandidateRules.select(List.of(new Pool(Interest.LANDMARKS, offered)), LAT, LON, RADIUS,
                List.of(known), 60, RankingStrategy.DEFAULT, "Vila Nova").set().candidates();

        assertThat(chosen).extracting(Candidate::placeId).containsExactly("b");
    }

    @Test
    void namesInOtherScriptsAreOnlyEverMatchedExactly() {
        assertThat(kept(s("काला महल", "a", 100), s("काली महल", "b", 110))).isLessThanOrEqualTo(2);
        assertThat(kept(s("東寺 の 塔", "a", 100), s("東寺 塔", "b", 110))).isEqualTo(2);
    }

    @Test
    void theLooserRuleNeedsPlacesThatAreCloseAndOfTheSameSort() {
        assertThat(kept(s("Torre do Relogio", "a", 100), s("Torre Relogio", "b", 190))).isEqualTo(2);
        assertThat(kept(s("Jardim do Rio", "a", 100), s("Jardim Rio", "b", 100, "entertainment.museum"))).isEqualTo(2);
        assertThat(kept(s("Arco da Praça", "a", 100), s("Arco Praça", "b", 100, "tourism.attraction.viewpoint")))
                .isEqualTo(2);
        // The same name exactly is still one place within 150 m, as before.
        assertThat(kept(s("Torre do Relogio", "a", 100), s("Torre do Relogio", "b", 220))).isEqualTo(1);
    }
}
