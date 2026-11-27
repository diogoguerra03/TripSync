package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

/** Phase 6.2: parsing of "place", its normalisation, and what a PATCH does to the stored one. */
class ActivityPlaceRequestTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final Place STORED =
            new Place(38.691584, -9.215977, PlaceSource.GEOAPIFY, "abc123", "© OpenStreetMap contributors");

    private static ActivityRequest create(String json) {
        return ActivityRequest.forCreate(JSON, json.getBytes(StandardCharsets.UTF_8));
    }

    private static ActivityRequest patch(String members) {
        return ActivityRequest.forPatch(JSON, ("{\"version\":0," + members + "}").getBytes(StandardCharsets.UTF_8));
    }

    private static Place created(String place) {
        return create("{\"title\":\"t\",\"place\":" + place + "}").toNewDraft().place();
    }

    private static String at(String latitude, String longitude) {
        return "{\"latitude\":" + latitude + ",\"longitude\":" + longitude + ",\"source\":\"GEOAPIFY\"}";
    }

    @SuppressWarnings("unchecked")
    private static List<String> refused(String place) {
        ActivityValidationException e = catchThrowableOfType(ActivityValidationException.class, () -> created(place));
        assertThat(e).as("refused: " + place).isNotNull();
        return ((List<Map<String, String>>) e.getBody().getProperties().get("errors")).stream()
                .map(m -> m.get("field")).toList();
    }

    private static ActivityDraft current(String locationName, String address, Place place) {
        return new ActivityDraft("t", "d", ActivityCategory.NATURE, LocalDate.of(2027, 5, 2), LocalTime.of(9, 0),
                null, locationName, address, place, ActivityStatus.PLANNED);
    }

    // ---- parsing

    @Test
    void anAbsentOrNullPlaceIsNone() {
        assertThat(create("{\"title\":\"t\"}").toNewDraft().place()).isNull();
        assertThat(created("null")).isNull();
    }

    @Test
    void aWholePlaceIsKeptAndItsOptionalPartsMayBeAbsentOrNull() {
        assertThat(created("{\"latitude\":38.691584,\"longitude\":-9.215977,\"source\":\"GEOAPIFY\","
                + "\"placeId\":\"abc123\",\"attribution\":\"© OpenStreetMap contributors\",\"unknown\":1}"))
                .isEqualTo(STORED);
        assertThat(created(at("1", "2"))).isEqualTo(new Place(1, 2, PlaceSource.GEOAPIFY, null, null));
        assertThat(created("{\"latitude\":1,\"longitude\":2,\"source\":\"GEOAPIFY\",\"placeId\":null,"
                + "\"attribution\":null}")).isEqualTo(new Place(1, 2, PlaceSource.GEOAPIFY, null, null));
        assertThat(created("{\"latitude\":1,\"longitude\":2,\"source\":\"GEOAPIFY\","
                + "\"attribution\":\"GeoNames (CC BY 4.0)\"}").attribution()).isEqualTo("GeoNames (CC BY 4.0)");
    }

    @ParameterizedTest
    @CsvSource({"38.6915844999,38.691584", "38.6915845,38.691585", "-9.2159775,-9.215978", "0.0000004,0.0",
        "-0.0000004,0.0", "-0.0,0.0", "-0,0.0", "90,90.0", "-90,-90.0", "8.9e1,89.0"})
    void coordinatesAreRoundedToSixDecimalsAndNeverNegativeZero(String sent, double stored) {
        Place place = created(at(sent, sent));

        // Double.compare tells -0.0 from 0.0, as record equality does.
        assertThat(Double.compare(place.latitude(), stored)).isZero();
        assertThat(Double.compare(place.longitude(), stored)).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"90.0000001", "-90.0000001", "91", "180", "1e400", "-1e400", "\"38.7\"", "true", "null",
        "{}", "[]"})
    void aLatitudeMustBeANumberWithinRangeBeforeRounding(String latitude) {
        assertThat(refused(at(latitude, "0"))).containsExactly("place.latitude");
    }

    @ParameterizedTest
    @ValueSource(strings = {"180.0000001", "-180.0000001", "361", "1e400", "\"-9.2\"", "false", "null"})
    void aLongitudeMustBeANumberWithinRangeBeforeRounding(String longitude) {
        assertThat(refused(at("0", longitude))).containsExactly("place.longitude");
    }

    @Test
    void theLimitsThemselvesAreAcceptedAndHugeIntegersAreRefused() {
        assertThat(created(at("-90", "180")).longitude()).isEqualTo(180);
        assertThat(refused(at("1" + "0".repeat(400), "0"))).containsExactly("place.latitude");
    }

    @ParameterizedTest
    @ValueSource(strings = {"NaN", "Infinity", "-Infinity"})
    void nonFiniteLiteralsAreNotJson(String literal) {
        ActivityValidationException e =
                catchThrowableOfType(ActivityValidationException.class, () -> created(at(literal, "0")));

        assertThat(e.getBody().getDetail()).isEqualTo("Malformed request body.");
    }

    @Test
    void aRepeatedKeyInsideThePlaceIsMalformed() {
        ActivityValidationException e = catchThrowableOfType(ActivityValidationException.class,
                () -> created("{\"latitude\":1,\"latitude\":2,\"longitude\":2,\"source\":\"GEOAPIFY\"}"));

        assertThat(e.getBody().getDetail()).isEqualTo("Malformed request body.");
    }

    @Test
    void aPartialPlaceNamesEveryMissingPart() {
        assertThat(refused("{}")).containsExactly("place.latitude", "place.longitude", "place.source");
        assertThat(refused("{\"latitude\":1,\"source\":\"GEOAPIFY\"}")).containsExactly("place.longitude");
        assertThat(refused("{\"longitude\":1,\"source\":\"GEOAPIFY\"}")).containsExactly("place.latitude");
        assertThat(refused("{\"latitude\":1,\"longitude\":1}")).containsExactly("place.source");
        assertThat(refused("{\"placeId\":\"x\",\"attribution\":\"y\"}"))
                .containsExactly("place.latitude", "place.longitude", "place.source");
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"\"", "\"geoapify\"", "\"GOOGLE\"", "\"GEOAPIFY \"", "null", "1"})
    void onlyTheExactSupportedSourceIsAccepted(String source) {
        assertThat(refused("{\"latitude\":1,\"longitude\":1,\"source\":" + source + "}"))
                .containsExactly("place.source");
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"\"", "\" \"", "\" x\"", "\"x \"", "\"a\\nb\"", "\"a\\u0000b\"", "\"a\\u200Bb\"",
        "\"a\\u00A0b\"", "\"\\ud800\"", "1", "{}"})
    void providerTextIsRefusedRatherThanCleaned(String text) {
        for (String name : new String[] {"placeId", "attribution"}) {
            String place = "{\"latitude\":1,\"longitude\":1,\"source\":\"GEOAPIFY\",\"" + name + "\":" + text + "}";
            assertThat(refused(place)).containsExactly("place." + name);
        }
    }

    @ParameterizedTest
    @CsvSource({"placeId,512", "attribution,300"})
    void providerTextHasTheColumnsLength(String name, int max) {
        String start = "{\"latitude\":1,\"longitude\":1,\"source\":\"GEOAPIFY\",\"" + name + "\":\"";

        assertThat(created(start + "x".repeat(max) + "\"}")).isNotNull();
        assertThat(refused(start + "x".repeat(max + 1) + "\"}")).containsExactly("place." + name);
    }

    @ParameterizedTest
    @ValueSource(strings = {"1", "\"x\"", "true", "[]", "[1,2]"})
    void anythingButAnObjectOrNullIsRefused(String place) {
        assertThat(refused(place)).containsExactly("place");
    }

    @Test
    void neitherThePlaceNorItsErrorsRepeatWhatWasSent() {
        ActivityValidationException e = catchThrowableOfType(ActivityValidationException.class,
                () -> created("{\"latitude\":123.456,\"longitude\":1,\"source\":\"secret\"}"));

        assertThat(e.getBody().getProperties().toString()).doesNotContain("123.456", "secret");
        assertThat(STORED.toString()).isEqualTo("Place[redacted]");
    }

    // ---- PATCH

    @Test
    void aPatchKeepsAnAbsentPlaceClearsANullOneAndReplacesWithAWholeOne() {
        ActivityDraft current = current("Tower", "Av. Brasilia", STORED);

        assertThat(patch("\"title\":\"new\"").applyTo(current).place()).isEqualTo(STORED);
        assertThat(patch("\"place\":null").applyTo(current))
                .isEqualTo(current("Tower", "Av. Brasilia", null));
        // Nothing of the old place survives a replacement: this one has no id and no attribution.
        assertThat(patch("\"place\":" + at("1", "2")).applyTo(current).place())
                .isEqualTo(new Place(1, 2, PlaceSource.GEOAPIFY, null, null));
    }

    @Test
    void aPlaceAloneIsSomethingToChange() {
        assertThat(patch("\"place\":null").version()).isZero();
    }

    @Test
    void theSamePlaceWrittenDifferentlyIsNoChange() {
        ActivityDraft current = current("Tower", "Av. Brasilia", STORED);

        assertThat(patch("\"place\":{\"source\":\"GEOAPIFY\",\"longitude\":-9.2159770004,\"latitude\":38.6915840001,"
                + "\"attribution\":\"© OpenStreetMap contributors\",\"placeId\":\"abc123\"}").applyTo(current))
                .isEqualTo(current);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        // renaming, adding a name or sending the same normalised address keeps the location
        "Tower | Av. Brasilia | \"locationName\":\"Meet here\"                     | true",
        "Tower | Av. Brasilia | \"locationName\":null                              | true",
        "Tower | Av. Brasilia | \"address\":\"  Av. Brasilia\\u00A0 \"            | true",
        "      | Av. Brasilia | \"locationName\":\"Tower\"                         | true",
        "Tower |              | \"address\":\"   \"                               | true",
        "Tower |              | \"address\":null                                  | true",
        // a different, new or removed address drops it
        "Tower | Av. Brasilia | \"address\":\"Rua Augusta 24\"                    | false",
        "Tower | Av. Brasilia | \"address\":null                                  | false",
        "Tower | Av. Brasilia | \"address\":\"\"                                  | false",
        "Tower |              | \"address\":\"Rua Augusta 24\"                    | false",
        "Tower | Av. Brasilia | \"address\":\"Av. BRASILIA\"                      | false",
        // removing the last text drops it
        "Tower |              | \"locationName\":null                             | false",
        "Tower | Av. Brasilia | \"locationName\":null,\"address\":null            | false"})
    void whatATextChangeDoesToAnUnmentionedPlace(String name, String address, String members, boolean kept) {
        assertThat(patch(members).applyTo(current(name, address, STORED)).place())
                .isEqualTo(kept ? STORED : null);
    }

    @Test
    void aPlaceWithoutAnyTextSurvivesChangesOfOtherThings() {
        ActivityDraft current = current(null, null, STORED);

        assertThat(patch("\"title\":\"new\"").applyTo(current).place()).isEqualTo(STORED);
        assertThat(patch("\"locationName\":null,\"address\":null").applyTo(current).place()).isEqualTo(STORED);
    }

    @Test
    void aSentPlaceWinsOverTheTextRules() {
        ActivityDraft current = current("Tower", "Av. Brasilia", STORED);
        Place other = new Place(1, 2, PlaceSource.GEOAPIFY, null, null);

        assertThat(patch("\"address\":\"New\",\"place\":" + at("1", "2")).applyTo(current).place()).isEqualTo(other);
        assertThat(patch("\"locationName\":null,\"address\":null,\"place\":" + at("1", "2")).applyTo(current).place())
                .isEqualTo(other);
        // Sent unchanged together with a new address: the client's word is that it still holds.
        assertThat(patch("\"address\":\"New\",\"place\":{\"latitude\":38.691584,\"longitude\":-9.215977,"
                + "\"source\":\"GEOAPIFY\",\"placeId\":\"abc123\",\"attribution\":\"© OpenStreetMap contributors\"}")
                .applyTo(current).place()).isEqualTo(STORED);
    }
}
