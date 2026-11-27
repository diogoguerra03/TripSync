package com.tripsync.places;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

class PlaceSearchRequestTest {

    private static final JsonMapper JSON = new JsonMapper();

    private static PlaceSearchRequest parse(String body) {
        return PlaceSearchRequest.parse(JSON, body.getBytes(StandardCharsets.UTF_8));
    }

    private static PlaceSearchException refused(String body) {
        PlaceSearchException e = catchThrowableOfType(PlaceSearchException.class, () -> parse(body));
        assertThat(e).as(body).isNotNull();
        assertThat(e.getStatusCode().value()).isEqualTo(400);
        return e;
    }

    @SuppressWarnings("unchecked")
    private static String field(String body) {
        return ((List<Map<String, String>>) refused(body).getBody().getProperties().get("errors")).get(0).get("field");
    }

    private static String query(String text) {
        return JSON.writeValueAsString(Map.of("query", text));
    }

    @Test
    void theQueryIsNormalisedAndTheLanguageDefaultsToEnglish() {
        assertThat(parse(query(" 　Rua  Augusta   24  ")))
                .isEqualTo(new PlaceSearchRequest("Rua Augusta 24", "en"));
        assertThat(parse("{\"query\":\"abc\",\"language\":null}").language()).isEqualTo("en");
        assertThat(parse("{\"query\":\"abc\",\"language\":\"ja\"}").language()).isEqualTo("ja");
    }

    @Test
    void theLengthIsThreeToAHundredCodePointsAfterNormalising() {
        assertThat(parse(query("abc")).query()).isEqualTo("abc");
        assertThat(parse(query("😀".repeat(100))).query()).hasSize(200);
        assertThat(field(query("ab"))).isEqualTo("query");
        assertThat(field(query("😀😀"))).isEqualTo("query"); // two characters, four chars
        assertThat(parse(query("x".repeat(50) + "     " + "y".repeat(49))).query()).hasSize(100);
        assertThat(field(query("     "))).isEqualTo("query");
        assertThat(field(query("x".repeat(101)))).isEqualTo("query");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"query\":null}", "{\"query\":123}", "{\"query\":[\"abc\"]}",
        "{\"query\":\"a\\nbc\"}", "{\"query\":\"a\\u0000bc\"}", "{\"query\":\"a\\u200Bbc\"}",
        "{\"query\":\"\\u2800\\u2800\\u2800\"}"})
    void anythingButSafeTextIsNotAQuery(String body) {
        assertThat(field(body)).isEqualTo("query");
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"\"", "\"EN\"", "\"eng\"", "\"e\"", "\"zz\"", "\"en-US\"", "\"en&filter=x\"", "5"})
    void theLanguageIsAnIsoCode(String language) {
        assertThat(field("{\"query\":\"abc\",\"language\":" + language + "}")).isEqualTo("language");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{", "[]", "\"abc\"", "null", "{\"query\":\"abc\"} x",
        "{\"query\":\"abc\",\"query\":\"def\"}"})
    void anythingButOneObjectIsMalformed(String body) {
        assertThat(refused(body).getBody().getDetail()).isEqualTo("Malformed request body.");
    }

    @Test
    void theBodyIsBounded() {
        String object = query("abc");
        String largest = object + " ".repeat(PlaceSearchRequest.MAX_BODY_BYTES - object.length());
        assertThat(parse(largest).query()).isEqualTo("abc");
        assertThat(refused(largest + " ").getBody().getDetail()).isEqualTo("Malformed request body.");
    }

    @Test
    void neitherTheRequestNorItsErrorsRepeatWhatWasTyped() {
        assertThat(parse(query("secret place")).toString()).doesNotContain("secret");
        assertThat(refused(query("secret\u0007place")).getBody().toString()).doesNotContain("secret");
    }
}
