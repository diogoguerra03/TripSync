package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.tripsync.trip.TripDates;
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

/** Parsing of the request body and the rules of the resulting activity, without a database. */
class ActivityRequestTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final TripDates TRIP = new TripDates(LocalDate.of(2027, 5, 1), LocalDate.of(2027, 5, 7));

    private static byte[] bytes(String json) {
        return json.getBytes(StandardCharsets.UTF_8);
    }

    private static ActivityRequest create(String json) {
        return ActivityRequest.forCreate(JSON, bytes(json));
    }

    private static ActivityRequest patch(String json) {
        return ActivityRequest.forPatch(JSON, bytes(json));
    }

    @SuppressWarnings("unchecked")
    private static List<String> refusedFields(Runnable parse) {
        ActivityValidationException e = catchThrowableOfType(ActivityValidationException.class, parse::run);
        assertThat(e).as("refused").isNotNull();
        return ((List<Map<String, String>>) e.getBody().getProperties().get("errors")).stream()
                .map(m -> m.get("field")).toList();
    }

    private static String detail(Runnable parse) {
        return catchThrowableOfType(ActivityValidationException.class, parse::run).getBody().getDetail();
    }

    @ParameterizedTest
    @ValueSource(strings = {"00:00", "09:05", "12:30", "23:59"})
    void wholeMinutesOfADayAreTimes(String time) {
        ActivityDraft draft = create("{\"startTime\":\"" + time + "\"}").toNewDraft();
        assertThat(draft.startTime()).isEqualTo(LocalTime.parse(time));
    }

    @ParameterizedTest
    @ValueSource(strings = {"24:00", "23:60", "9:00", "09:0", "09:00:00", "09:00:30", "09:00.5", "09:00Z",
        "09:00+01:00", " 09:00", "09:00 ", "0900", "", "noon", "٠٩:00"})
    void anythingElseIsNotATime(String time) {
        for (String field : new String[] {"startTime", "endTime"}) {
            assertThat(refusedFields(() -> create("{\"" + field + "\":" + JSON.writeValueAsString(time) + "}")))
                    .containsExactly(field);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"2027-02-30", "2027-13-01", "2027-5-01", "27-05-01", "+12027-05-01", "-2027-05-01",
        "2027-05-01T00:00", "01-05-2027", "", "tomorrow", "999999999-12-31"})
    void onlyAStrictIsoDateIsADate(String date) {
        assertThat(refusedFields(() -> create("{\"date\":" + JSON.writeValueAsString(date) + "}")))
                .containsExactly("date");
    }

    @ParameterizedTest
    @CsvSource({"title", "description", "category", "date", "startTime", "endTime", "locationName", "address",
        "status"})
    void everyPropertyMustBeAJsonString(String field) {
        for (String value : new String[] {"1", "true", "{}", "[]", "1.5"}) {
            assertThat(refusedFields(() -> create("{\"" + field + "\":" + value + "}"))).containsExactly(field);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"other", "Other", "OTHER ", "0", ""})
    void enumNamesAreExact(String name) {
        assertThat(refusedFields(() -> create("{\"category\":\"" + name + "\",\"status\":\"" + name + "\"}")))
                .containsExactly("category", "status");
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"0\"", "1.5", "1.0", "true", "-1", "2147483648", "{}", "null"})
    void versionIsANonNegativeJsonInteger(String version) {
        assertThat(refusedFields(() -> patch("{\"version\":" + version + ",\"title\":\"t\"}")))
                .containsExactly("version");
        assertThat(patch("{\"version\":2147483647,\"title\":\"t\"}").version()).isEqualTo(Integer.MAX_VALUE);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{", "[]", "\"x\"", "1", "null", "{} {}", "{\"title\":\"a\",\"title\":\"b\"}",
        "{\"x\":1,\"x\":2}", "{\"title\":\"a\"}x"})
    void anythingButOneObjectWithoutRepeatedKeysIsMalformed(String body) {
        assertThat(detail(() -> create(body))).isEqualTo("Malformed request body.");
        assertThat(detail(() -> patch(body))).isEqualTo("Malformed request body.");
    }

    @Test
    void anOversizedOrMissingBodyIsMalformed() {
        // Valid JSON on its own: only the size refuses it.
        String object = "{\"title\":\"t\"}";
        String largest = object + " ".repeat(ActivityRequest.MAX_BODY_BYTES - object.length());
        assertThat(create(largest).toNewDraft().title()).isEqualTo("t");
        assertThat(detail(() -> create(largest + " "))).isEqualTo("Malformed request body.");
        assertThat(detail(() -> ActivityRequest.forCreate(JSON, null))).isEqualTo("Malformed request body.");
    }

    @Test
    void aCreationDefaultsCategoryAndStatusAlsoWhenNullAndIgnoresServerFields() {
        for (String json : new String[] {"{\"title\":\"t\"}",
                "{\"title\":\"t\",\"category\":null,\"status\":null,\"version\":\"junk\",\"id\":5,\"position\":-1}"}) {
            ActivityDraft draft = create(json).toNewDraft();
            assertThat(draft).isEqualTo(new ActivityDraft("t", null, ActivityCategory.OTHER, null, null, null, null,
                    null, null, ActivityStatus.PLANNED));
        }
    }

    @Test
    void aPatchKeepsAbsentPropertiesAndClearsNullOnes() {
        ActivityDraft current = new ActivityDraft("t", "d", ActivityCategory.NATURE, LocalDate.of(2027, 5, 2),
                LocalTime.of(9, 0), LocalTime.of(10, 0), "l", "a", null, ActivityStatus.COMPLETED);

        assertThat(patch("{\"version\":0,\"title\":\"t\"}").applyTo(current)).isEqualTo(current);
        assertThat(patch("{\"version\":0,\"description\":null,\"locationName\":\" \",\"endTime\":null}")
                .applyTo(current))
                .isEqualTo(new ActivityDraft("t", null, ActivityCategory.NATURE, LocalDate.of(2027, 5, 2),
                        LocalTime.of(9, 0), null, null, "a", null, ActivityStatus.COMPLETED));
        assertThat(patch("{\"version\":0,\"date\":null}").applyTo(current).startTime()).isEqualTo(LocalTime.of(9, 0));
        assertThat(patch("{\"version\":0,\"title\":null}").applyTo(current).title()).isNull();
    }

    @Test
    void aPatchNeedsAVersionAndSomethingToChangeAndRefusesNullEnums() {
        assertThat(refusedFields(() -> patch("{\"title\":\"t\"}"))).containsExactly("version");
        assertThat(detail(() -> patch("{\"version\":0}"))).isEqualTo("No fields to update.");
        assertThat(detail(() -> patch("{\"version\":0,\"id\":\"x\",\"position\":1}")))
                .isEqualTo("No fields to update.");
        assertThat(refusedFields(() -> patch("{\"version\":0,\"category\":null,\"status\":null}")))
                .containsExactly("category", "status");
    }

    // ---- the resulting activity

    private static List<String> problems(String json, LocalDate previous) {
        return create(json).toNewDraft().problems(previous, TRIP).stream().map(m -> m.get("field")).toList();
    }

    @Test
    void theTripDatesApplyOnlyToADateThatIsNew() {
        String outside = "{\"title\":\"t\",\"date\":\"2027-06-01\"}";
        assertThat(problems(outside, null)).containsExactly("date");
        assertThat(problems(outside, LocalDate.of(2027, 5, 2))).containsExactly("date");
        assertThat(problems(outside, LocalDate.of(2027, 6, 1))).isEmpty();
        for (String day : new String[] {"2027-05-01", "2027-05-07"}) {
            assertThat(problems("{\"title\":\"t\",\"date\":\"" + day + "\"}", null)).isEmpty();
        }
    }

    @Test
    void timesNeedADateAndAnEndNeedsAnotherStart() {
        assertThat(problems("{\"title\":\"t\",\"startTime\":\"10:00\",\"endTime\":\"11:00\"}", null))
                .containsExactly("startTime");
        String day = "{\"title\":\"t\",\"date\":\"2027-05-02\",";
        assertThat(problems(day + "\"endTime\":\"11:00\"}", null)).containsExactly("endTime");
        assertThat(problems(day + "\"startTime\":\"11:00\",\"endTime\":\"11:00\"}", null)).containsExactly("endTime");
        assertThat(problems(day + "\"startTime\":\"23:00\",\"endTime\":\"01:00\"}", null)).isEmpty();
    }

    @Test
    void noMessageRepeatsAValueAndNothingPrintsUserText() {
        ActivityRequest request = create("{\"title\":\"secret-title\",\"description\":\"secret-notes\"}");
        assertThat(request.toString()).doesNotContain("secret");
        assertThat(request.toNewDraft().toString()).doesNotContain("secret");
        ActivityValidationException e = catchThrowableOfType(ActivityValidationException.class,
                () -> create("{\"date\":\"secret-date\",\"category\":\"secret-category\"}"));
        assertThat(e.getBody().toString()).doesNotContain("secret");
    }
}
