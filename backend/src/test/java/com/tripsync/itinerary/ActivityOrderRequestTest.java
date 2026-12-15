package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.json.JsonMapper;

class ActivityOrderRequestTest {

    private static final UUID A = UUID.fromString("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static final UUID B = UUID.fromString("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    private static ActivityOrderRequest parse(String body) {
        return ActivityOrderRequest.parse(new JsonMapper(), body.getBytes(StandardCharsets.UTF_8));
    }

    private static ActivityValidationException refused(String body) {
        return catchThrowableOfType(ActivityValidationException.class, () -> parse(body));
    }

    private static String ids(int count) {
        return IntStream.range(0, count).mapToObj(i -> "\"" + new UUID(0, i) + "\"").collect(Collectors.joining(","));
    }

    @Test
    void readsADayOrTheBacklogAndKeepsTheOrderIgnoringOtherProperties() {
        assertThat(parse("{\"date\":\"2027-05-02\",\"activityIds\":[\"" + B + "\",\"" + A + "\"],\"position\":9}"))
                .isEqualTo(new ActivityOrderRequest(LocalDate.of(2027, 5, 2), List.of(B, A), null));
        assertThat(parse("{\"date\":null,\"activityIds\":[]}")).isEqualTo(new ActivityOrderRequest(null, List.of(), null));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "{\"activityIds\":[]}|date|is required",
            "{\"date\":5,\"activityIds\":[]}|date|must be a string",
            "{\"date\":\"2027-02-30\",\"activityIds\":[]}|date|must be a valid date (yyyy-MM-dd)",
            "{\"date\":\"\",\"activityIds\":[]}|date|must be a valid date (yyyy-MM-dd)",
            "{\"date\":null}|activityIds|is required",
            "{\"date\":null,\"activityIds\":null}|activityIds|is required",
            "{\"date\":null,\"activityIds\":\"x\"}|activityIds|must be an array",
            "{\"date\":null,\"activityIds\":[null]}|activityIds|must contain only activity ids",
            "{\"date\":null,\"activityIds\":[1]}|activityIds|must contain only activity ids",
            "{\"date\":null,\"activityIds\":[\"3-3-3-3-3\"]}|activityIds|must contain only activity ids",
            "{\"date\":null,\"activityIds\":[],\"expectedActivityIds\":\"x\"}|expectedActivityIds|must be an array",
            "{\"date\":null,\"activityIds\":[],\"expectedActivityIds\":[7]}|expectedActivityIds|must contain only activity ids",
            "{\"date\":null,\"activityIds\":[\"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa\","
                    + "\"AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA\"]}|activityIds|must not repeat an id",
    })
    void namesTheFieldThatIsWrong(String body, String field, String message) {
        assertThat(refused(body).getBody().getProperties().get("errors"))
                .isEqualTo(List.of(Map.of("field", field, "message", message)));
    }

    @Test
    void theOrderTheCallerWasLookingAtIsOptionalAndKeptInOrder() {
        assertThat(parse("{\"date\":null,\"activityIds\":[\"" + B + "\",\"" + A + "\"],\"expectedActivityIds\":[\"" + A
                + "\",\"" + B + "\"]}").expectedActivityIds()).containsExactly(A, B);
        assertThat(parse("{\"date\":null,\"activityIds\":[],\"expectedActivityIds\":null}").expectedActivityIds())
                .isNull();
    }

    @Test
    void acceptsAsManyIdsAsATripCanHoldAndNoMore() {
        assertThat(parse("{\"date\":null,\"activityIds\":[" + ids(500) + "]}").activityIds()).hasSize(500);
        assertThat(refused("{\"date\":null,\"activityIds\":[" + ids(501) + "]}").getBody().getProperties().toString())
                .contains("must have at most 500 items");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "[]", "{", "{\"date\":null,\"activityIds\":[]} x", "{\"date\":null,\"date\":null,\"activityIds\":[]}",
    })
    void aBodyThatIsNotOneObjectIsMalformed(String body) {
        assertThat(refused(body).getBody().getDetail()).isEqualTo("Malformed request body.");
    }

    @Test
    void anOversizedBodyIsMalformed() {
        String padding = " ".repeat(ActivityRequest.MAX_BODY_BYTES);
        assertThat(refused("{\"date\":null,\"activityIds\":[]}" + padding).getBody().getDetail())
                .isEqualTo("Malformed request body.");
    }
}
