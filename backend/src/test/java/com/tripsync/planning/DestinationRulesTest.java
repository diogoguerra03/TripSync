package com.tripsync.planning;

import static com.tripsync.planning.CandidateTestData.match;
import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.planning.DestinationRules.Resolution;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class DestinationRulesTest {

    private static Resolution resolve(String city, String country, DestinationMatch... matches) {
        return DestinationRules.resolve(city, country, List.of(matches));
    }

    @Test
    void oneCityOfTheTripsCountryIsFound() {
        assertThat(resolve("Lisbon", "PT", match("Lisbon", "pt", "city", 38.72, -9.14, .9)))
                .isInstanceOfSatisfying(Resolution.Found.class, f -> {
                    assertThat(f.centre().latitude()).isEqualTo(38.72);
                    assertThat(f.centre().longitude()).isEqualTo(-9.14);
                });
    }

    @Test
    void nothingIsNotFound() {
        assertThat(resolve("Lisbon", "PT")).isInstanceOf(Resolution.NotFound.class);
    }

    @Test
    void aResultOfAnotherCountryIsNeverUsedEvenWhenItIsTheOnlyOneWithThatName() {
        assertThat(resolve("Valencia", "ES", match("Valencia", "ve", "city", 10.16, -68.0, .99)))
                .isInstanceOf(Resolution.NotFound.class);
        assertThat(resolve("Valencia", "ES", match("Valencia", "ve", "city", 10.16, -68.0, .99),
                match("Valencia", "es", "city", 39.47, -0.38, .5))).isInstanceOf(Resolution.Found.class)
                .extracting(r -> ((Resolution.Found) r).centre().latitude()).isEqualTo(39.47);
    }

    @ParameterizedTest
    @CsvSource({"street", "suburb", "district", "amenity", "postcode", "county", "state", "country", "unknown"})
    void onlyACityIsADestination(String type) {
        assertThat(resolve("Lisbon", "PT", match("Lisbon", "pt", type, 38.72, -9.14, .9)))
                .isInstanceOf(Resolution.NotFound.class);
    }

    @Test
    void aDifferentNameIsNotTheDestinationEvenWhenItIsTheTopResult() {
        assertThat(resolve("Lisbon", "PT", match("Lisbon Airport Hotel", "pt", "city", 1, 1, .99),
                match("Lisboa Norte", "pt", "city", 2, 2, .98))).isInstanceOf(Resolution.NotFound.class);
    }

    @ParameterizedTest
    @CsvSource({"São Paulo,sao paulo", "SÃO PAULO,São-Paulo", "  Reykjavík  ,REYKJAVIK", "Zürich,Zurich",
        "Saint-Étienne,saint etienne", "New  York,new york", "Kyōto,Kyoto"})
    void caseAccentsAndPunctuationAreFoldedAway(String tripCity, String providerName) {
        assertThat(resolve(tripCity, "xx", match(providerName, "xx", "city", 1, 1, .9)))
                .isInstanceOf(Resolution.Found.class);
    }

    @Test
    void anyOfTheNamesOfAMatchCounts() {
        DestinationMatch porto = new DestinationMatch(List.of("Porto", "Oporto"), "pt", "city", 41.15, -8.61, .9);

        assertThat(resolve("Oporto", "PT", porto)).isInstanceOf(Resolution.Found.class);
    }

    @Test
    void twoComparableCitiesOfTheSameNameInDifferentPlacesAreAmbiguous() {
        assertThat(resolve("Springfield", "US", match("Springfield", "us", "city", 39.8, -89.6, .8),
                match("Springfield", "us", "city", 37.2, -93.3, .75))).isInstanceOf(Resolution.Ambiguous.class);
    }

    @Test
    void aMuchWeakerSecondCityDoesNotMakeItAmbiguous() {
        assertThat(resolve("Springfield", "US", match("Springfield", "us", "city", 39.8, -89.6, .95),
                match("Springfield", "us", "city", 37.2, -93.3, .4))).isInstanceOf(Resolution.Found.class);
    }

    @Test
    void withoutConfidencesTwoPlacesAreAmbiguousBecauseNothingSaysOneIsBetter() {
        assertThat(resolve("Springfield", "US", match("Springfield", "us", "city", 39.8, -89.6, null),
                match("Springfield", "us", "city", 37.2, -93.3, null))).isInstanceOf(Resolution.Ambiguous.class);
        assertThat(resolve("Springfield", "US", match("Springfield", "us", "city", 39.8, -89.6, .9),
                match("Springfield", "us", "city", 37.2, -93.3, null))).isInstanceOf(Resolution.Ambiguous.class);
    }

    @Test
    void theSameCityListedTwiceNearbyIsNotAmbiguous() {
        assertThat(resolve("Lisbon", "PT", match("Lisbon", "pt", "city", 38.72, -9.14, .9),
                match("Lisbon", "pt", "city", 38.73, -9.15, .9))).isInstanceOf(Resolution.Found.class);
    }

    @Test
    void theFirstOfTheNearDuplicatesIsTheCentre() {
        assertThat(resolve("Lisbon", "PT", match("Lisbon", "pt", "city", 38.72, -9.14, .9),
                match("Lisbon", "pt", "city", 38.73, -9.15, .9)))
                .extracting(r -> ((Resolution.Found) r).centre().latitude()).isEqualTo(38.72);
    }

    @Test
    void aBlankOrSymbolOnlyCityIsNeverResolved() {
        assertThat(resolve("   ", "PT", match("   ", "pt", "city", 1, 1, .9))).isInstanceOf(Resolution.NotFound.class);
        assertThat(resolve("---", "PT", match("---", "pt", "city", 1, 1, .9))).isInstanceOf(Resolution.NotFound.class);
        assertThat(DestinationRules.key("---", "PT")).isEmpty();
        assertThat(DestinationRules.key("São  Paulo", "BR")).contains("sao paulo|br");
    }

    @Test
    void theCentreIsNotPrinted() {
        assertThat(new DestinationRules.Centre(38.123456, -9.654321).toString()).doesNotContain("38.12", "9.65");
    }
}
