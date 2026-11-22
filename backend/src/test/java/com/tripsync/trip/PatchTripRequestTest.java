package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.exc.MismatchedInputException;
import tools.jackson.databind.json.JsonMapper;

class PatchTripRequestTest {

    // A plain mapper: FAIL_ON_UNKNOWN_PROPERTIES is on by default, so ignoring unknown keys is the class's doing.
    private static final JsonMapper JSON = new JsonMapper();

    private static PatchTripRequest read(String json) {
        return JSON.readValue(json, PatchTripRequest.class);
    }

    @Test
    void emptyObjectHasNoFields() {
        assertThat(read("{}").hasNoFields()).isTrue();
    }

    @Test
    void onlyUnknownKeysHaveNoFields() {
        PatchTripRequest p = read("{\"id\":\"x\",\"ownerId\":\"y\",\"createdAt\":\"z\",\"updatedAt\":1,\"present\":[1],"
                + "\"extra\":{\"a\":1}}");
        assertThat(p.hasNoFields()).isTrue();
        assertThat(p.has("id")).isFalse();
        assertThat(p.has("ownerId")).isFalse();
    }

    @Test
    void absentKeysAreNotPresentAndPresentKeysAreTracked() {
        PatchTripRequest p = read("{\"name\":\"  Roma \",\"startDate\":\"2027-04-10\"}");
        assertThat(p.hasNoFields()).isFalse();
        assertThat(p.has("name")).isTrue();
        assertThat(p.has("startDate")).isTrue();
        assertThat(p.has("endDate")).isFalse();
        assertThat(p.has("description")).isFalse();
        assertThat(p.name()).isEqualTo("Roma");
        assertThat(p.startDate()).isEqualTo(LocalDate.of(2027, 4, 10));
    }

    @Test
    void explicitNullIsPresentWithNullValueForEveryField() {
        PatchTripRequest p = read("{\"name\":null,\"destinationCity\":null,\"destinationCountry\":null,"
                + "\"startDate\":null,\"endDate\":null,\"description\":null}");
        for (String key : new String[] {"name", "destinationCity", "destinationCountry", "startDate", "endDate", "description"}) {
            assertThat(p.has(key)).as(key).isTrue();
        }
        assertThat(p.name()).isNull();
        assertThat(p.destinationCity()).isNull();
        assertThat(p.destinationCountry()).isNull();
        assertThat(p.startDate()).isNull();
        assertThat(p.endDate()).isNull();
        assertThat(p.description()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"null", "\"\"", "\"   \"", "\"\\n\\t \""})
    void nullEmptyAndBlankDescriptionAllClearIt(String value) {
        PatchTripRequest p = read("{\"description\":" + value + "}");
        assertThat(p.has("description")).isTrue();
        assertThat(p.description()).isNull();
    }

    @Test
    void blankLineFieldsStayBlankSoValidationRejectsThem() {
        PatchTripRequest p = read("{\"name\":\"   \",\"destinationCity\":\"\",\"destinationCountry\":\" \"}");
        assertThat(p.name()).isEmpty();
        assertThat(p.destinationCity()).isEmpty();
        assertThat(p.destinationCountry()).isEmpty();
    }

    @Test
    void textIsNormalisedLikeCreate() {
        PatchTripRequest p = read("{\"name\":\"\\u00a0Roma\\u00a0\",\"destinationCountry\":\" pt \","
                + "\"description\":\" a\\r\\nb \"}");
        assertThat(p.name()).isEqualTo("Roma");
        assertThat(p.destinationCountry()).isEqualTo("PT");
        assertThat(p.description()).isEqualTo("a\nb");
    }

    @ParameterizedTest
    @ValueSource(strings = {"1", "true", "[\"a\"]", "{\"a\":1}"})
    void nonStringTextIsRejected(String value) {
        for (String field : new String[] {"name", "destinationCity", "destinationCountry", "description"}) {
            assertThatThrownBy(() -> read("{\"" + field + "\":" + value + "}"))
                    .isInstanceOf(MismatchedInputException.class);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"20270410", "true", "\"2027-3-1\"", "\"2027-02-30\"", "\"2027-04-10T10:00:00Z\"", "\"\""})
    void nonStrictDatesAreRejected(String value) {
        for (String field : new String[] {"startDate", "endDate"}) {
            assertThatThrownBy(() -> read("{\"" + field + "\":" + value + "}"))
                    .isInstanceOf(MismatchedInputException.class);
        }
    }
}
