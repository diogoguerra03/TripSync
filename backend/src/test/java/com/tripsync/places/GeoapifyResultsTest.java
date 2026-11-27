package com.tripsync.places;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.tripsync.common.TextRules;
import com.tripsync.itinerary.Place;
import com.tripsync.itinerary.PlaceSource;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

/** Mapping of a provider answer to suggestions. */
class GeoapifyResultsTest {

    private static final JsonMapper JSON = new JsonMapper();

    private static List<PlaceSuggestion> parse(String body) {
        return GeoapifyResults.parse(body.getBytes(StandardCharsets.UTF_8));
    }

    /** A minimal acceptable result, to be changed by one test at a time. */
    private static Map<String, Object> result() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("name", "Somewhere");
        result.put("lat", 1.5);
        result.put("lon", 2.5);
        result.put("datasource", new LinkedHashMap<>(Map.of("attribution", "A source")));
        return result;
    }

    private static Map<String, Object> with(String key, Object value) {
        Map<String, Object> result = result();
        result.put(key, value);
        return result;
    }

    private static List<PlaceSuggestion> parseResults(Object... results) {
        return parse(JSON.writeValueAsString(Map.of("results", List.of(results))));
    }

    private static PlaceSuggestion only(Map<String, Object> result) {
        List<PlaceSuggestion> suggestions = parseResults(result);
        assertThat(suggestions).hasSize(1);
        return suggestions.get(0);
    }

    @Test
    void theRecordedResultsKeepTheirCoordinatesIdentifiersAndTheCreditOfTheirOwnSource() {
        List<PlaceSuggestion> suggestions = GeoapifyResults.parse(PlaceSearchTestSupport.fixture());

        assertThat(suggestions).hasSize(2);
        PlaceSuggestion tower = suggestions.get(0);
        assertThat(tower.name()).isEqualTo("Tower of Belém");
        assertThat(tower.address()).isEqualTo("Tower of Belém, Avenida de Brasília, 1400-038 Lisbon, Portugal");
        assertThat(tower.category()).isEqualTo("tourism.sights");
        assertThat(tower.resultType()).isEqualTo("amenity");
        assertThat(tower.city()).isEqualTo("Lisbon");
        assertThat(tower.country()).isEqualTo("Portugal");
        assertThat(tower.place()).isEqualTo(new Place(38.691586, -9.215929, PlaceSource.GEOAPIFY,
                "5170873c388e6e22c0598c2fdae385584340f00102f901696b730100000000c0020192030f546f776572206f662042656c"
                        + "c3a96d",
                "© OpenStreetMap contributors (Open Database License)"));
        PlaceSuggestion lello = suggestions.get(1);
        assertThat(lello.place().attribution()).isEqualTo("GeoNames (CC BY 4.0)");
        assertThat(lello.place().placeId()).hasSize(128);
        // Not said by the provider, so not made up.
        assertThat(lello.city()).isNull();
        assertThat(lello.category()).isNull();
    }

    @Test
    void onlyAnAnswerThatIsNotAListOfResultsFails() {
        assertThat(parse("{\"results\":[]}")).isEmpty();
        for (String body : new String[] {"", "not json", "[]", "{}", "{\"results\":{}}", "{\"results\":null}",
            "{\"results\":[]} x", "{\"error\":\"Unauthorized\"}"}) {
            PlaceProviderException e = catchThrowableOfType(PlaceProviderException.class, () -> parse(body));
            assertThat(e).as(body).isNotNull();
            assertThat(e.category()).isEqualTo(PlaceProviderException.Category.MALFORMED);
            assertThat(e.getCause()).isNull();
        }
    }

    @Test
    void oneBadResultDoesNotSpoilTheOthersAndAtMostFiveAreReturned() {
        Object[] results = {"text", 1, with("lat", "1.5"), result(), result(), result(), result(), result(),
            result()};

        assertThat(parseResults(results)).hasSize(5);
        assertThat(parseResults(with("lat", null), "x")).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"lat,90.0000001", "lat,-91", "lon,180.5", "lon,-181", "lat,1e400"})
    void coordinatesOutOfRangeDropTheResult(String key, String value) {
        String body = "{\"results\":[{\"name\":\"x\",\"lat\":1,\"lon\":2,\"datasource\":{\"attribution\":\"a\"}}]}"
                .replaceFirst("\"" + key + "\":[0-9]", "\"" + key + "\":" + value);

        assertThat(parse(body)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"90,180", "-90,-180", "35.7,139.7", "-33.9,151.2", "40.7,-122.4"})
    void everyValidCoordinatePairIsKeptLongitudesBeyondNinetyIncluded(double latitude, double longitude) {
        Map<String, Object> result = with("lat", latitude);
        result.put("lon", longitude);

        assertThat(only(result).place().longitude()).isEqualTo(longitude);
        assertThat(only(result).place().latitude()).isEqualTo(latitude);
    }

    @Test
    void anIntegerTooLargeForANumberDropsOnlyItsResult() {
        String huge = "1" + "0".repeat(400);

        assertThat(parse("{\"results\":[{\"name\":\"x\",\"lat\":" + huge
                + ",\"lon\":2,\"datasource\":{\"attribution\":\"a\"}},"
                + "{\"name\":\"y\",\"lat\":1,\"lon\":2,\"datasource\":{\"attribution\":\"a\",\"license\":null}}]}"))
                .extracting(PlaceSuggestion::name).containsExactly("y");
    }

    @Test
    void theCategoryAndResultTypeAreCleanedToo() {
        Map<String, Object> result = with("category", "a\u200Bb" + "c".repeat(200));
        result.put("result_type", "x\ny");

        assertThat(only(result).category()).startsWith("abccc").hasSize(100);
        assertThat(only(result).resultType()).isEqualTo("x y");
    }

    @ParameterizedTest
    @ValueSource(strings = {"lat", "lon", "datasource"})
    void aResultWithoutCoordinatesOrSourceIsDropped(String key) {
        Map<String, Object> result = result();
        result.remove(key);

        assertThat(parseResults(result)).isEmpty();
    }

    @Test
    void aCreditThatCannotBeKeptExactlyDropsTheResultInsteadOfBeingCut() {
        for (Object datasource : new Object[] {"openstreetmap", Map.of(), Map.of("sourcename", "geonames"),
            Map.of("attribution", ""), Map.of("attribution", "a\nb"), Map.of("attribution", " padded "),
            Map.of("attribution", "x".repeat(301)), Map.of("attribution", 5),
            Map.of("attribution", "x".repeat(290), "license", "y".repeat(20)),
            Map.of("attribution", "a", "license", "b\u0000"), Map.of("attribution", "a", "license", 4)}) {
            assertThat(parseResults(with("datasource", datasource))).as(String.valueOf(datasource)).isEmpty();
        }
        assertThat(only(with("datasource", Map.of("attribution", "x".repeat(300)))).place().attribution()).hasSize(300);
    }

    @Test
    void anIdentifierThatCannotBeStoredIsLeftOutNeverCut() {
        assertThat(only(with("place_id", "i".repeat(512))).place().placeId()).hasSize(512);
        for (Object id : new Object[] {"i".repeat(513), "", " id", "a​b", 7}) {
            assertThat(only(with("place_id", id)).place().placeId()).as(String.valueOf(id)).isNull();
        }
        assertThat(only(result()).place().placeId()).isNull();
    }

    @Test
    void descriptiveTextIsCleanedAndCutToWhatAnActivityAccepts() {
        Map<String, Object> result = result();
        result.put("name", "  A  name\n with‍noise\u0007 " + "n".repeat(200));
        result.put("formatted", "😀".repeat(299) + " tail that does not fit");
        result.put("city", "c".repeat(150));
        result.put("country", "​​");
        result.put("category", 12);

        PlaceSuggestion suggestion = only(result);

        assertThat(suggestion.name()).startsWith("A name withnoise nnn");
        assertThat(suggestion.name().codePointCount(0, suggestion.name().length())).isEqualTo(100);
        assertThat(TextRules.lineProblem(suggestion.name(), Place.MAX_LOCATION_NAME)).isNull();
        // Cut at code points, and the space left at the cut is gone.
        assertThat(suggestion.address()).isEqualTo("😀".repeat(299));
        assertThat(TextRules.lineProblem(suggestion.address(), Place.MAX_ADDRESS)).isNull();
        assertThat(suggestion.city()).hasSize(100);
        assertThat(suggestion.country()).isNull();
        assertThat(suggestion.category()).isNull();
        // Normalising again, as saving an activity does, changes nothing.
        assertThat(TextRules.normalizeOptionalLine(suggestion.name())).isEqualTo(suggestion.name());
    }

    @Test
    void theNameFallsBackToTheProvidersOtherLinesAndWithoutAnyTheResultIsDropped() {
        Map<String, Object> result = result();
        result.remove("name");
        assertThat(parseResults(result)).isEmpty();

        result.put("formatted", "f".repeat(150));
        assertThat(only(result).name()).hasSize(100);
        assertThat(only(result).address()).hasSize(150);

        result.put("address_line1", "Rua Augusta 24");
        assertThat(only(result).name()).isEqualTo("Rua Augusta 24");
        result.put("name", "");
        assertThat(only(result).name()).isEqualTo("Rua Augusta 24");
        assertThat(only(result()).address()).isNull();
    }

    @Test
    void noSuggestionPrintsItsContent() {
        assertThat(only(result()).toString()).isEqualTo("PlaceSuggestion[redacted]");
        assertThat(PlaceSearchResponse.of(parseResults(result())).toString()).isEqualTo("PlaceSearchResponse[redacted]");
    }
}
