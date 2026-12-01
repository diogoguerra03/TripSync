package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** The strict bodies of the expense and settings routes. */
class ExpenseRequestsTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final String A = "00000000-0000-0000-0000-00000000000a";
    private static final String B = "00000000-0000-0000-0000-00000000000b";

    private static final String VALID = """
            {"clientKey":"%s","currency":"EUR","description":"Taxi","category":"TRANSPORT","amountMinor":100,
             "date":"2027-05-02","payerParticipantId":"%s","splitMethod":"EQUAL",
             "shares":[{"participantId":"%s"},{"participantId":"%s"}]}""".formatted(A, A, A, B);

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private static ExpenseRequests.Create create(String body) {
        return ExpenseRequests.create(JSON, bytes(body));
    }

    @SuppressWarnings("unchecked")
    private static List<String> fields(Runnable parse) {
        try {
            parse.run();
        } catch (ErrorResponseException e) {
            assertThat(e.getStatusCode().value()).isEqualTo(400);
            var errors = (List<Map<String, String>>) e.getBody().getProperties().get("errors");
            return errors.stream().map(error -> error.get("field")).toList();
        }
        throw new AssertionError("accepted");
    }

    private static void malformed(byte[] body) {
        assertThatThrownBy(() -> ExpenseRequests.create(JSON, body)).isInstanceOfSatisfying(
                ErrorResponseException.class,
                e -> assertThat(e.getBody().getDetail()).isEqualTo("Malformed request body."));
    }

    @Test
    void aWholeExpenseIsReadWithItsSharesWorkedOutAndUnknownPropertiesIgnored() {
        var request = create(VALID.replace("{\"clientKey\"",
                "{\"id\":\"x\",\"createdByUserId\":\"x\",\"version\":9,\"clientKey\""));

        assertThat(request.clientKey()).hasToString(A);
        assertThat(request.draft().shares()).extracting(Share::amountMinor).containsExactly(50L, 50L);
        assertThat(request.draft().notes()).isNull();
        assertThat(request.toString()).doesNotContain("Taxi");
    }

    @ParameterizedTest
    @ValueSource(strings = {"100.0", "100.5", "1e2", "\"100\"", "true", "null", "[100]", "99999999999999999999"})
    void theAmountIsAWholeJsonNumber(String amount) {
        assertThat(fields(() -> create(VALID.replace("\"amountMinor\":100", "\"amountMinor\":" + amount))))
                .containsExactly("amountMinor");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "\"amountMinor\":100        | \"amountMinor\":0                  | amountMinor",
        "\"amountMinor\":100        | \"amountMinor\":100000000000       | amountMinor",
        "\"amountMinor\":100        | \"amountMinor\":1                  | shares",
        "\"currency\":\"EUR\"       | \"currency\":\"HUF\"               | currency",
        "\"currency\":\"EUR\"       | \"currency\":\"eur\"               | currency",
        "\"description\":\"Taxi\"   | \"description\":\"  \"             | description",
        "\"description\":\"Taxi\"   | \"description\":7                  | description",
        "\"category\":\"TRANSPORT\" | \"category\":\"transport\"         | category",
        "\"date\":\"2027-05-02\"    | \"date\":\"2027-02-30\"            | date",
        "\"date\":\"2027-05-02\"    | \"date\":\"2027-5-2\"              | date",
        "\"splitMethod\":\"EQUAL\"  | \"splitMethod\":\"PERCENTAGE\"     | splitMethod",
        "\"splitMethod\":\"EQUAL\"  | \"splitMethod\":\"EXACT\"          | shares",
        "\"splitMethod\":\"EQUAL\"  | \"splitMethod\":\"EQUAL\",\"notes\":5 | notes"})
    void aWrongValueIsNamedByItsField(String from, String to, String field) {
        assertThat(VALID).contains(from);
        assertThat(fields(() -> create(VALID.replace(from, to)))).containsExactly(field);
    }

    @Test
    void sharesAreStrictAndEveryMissingFieldIsReportedTogether() {
        String shares = "[{\"participantId\":\"" + A + "\"},{\"participantId\":\"" + B + "\"}]";
        String[][] wrong = {
            {"[]", "shares"},
            {"{}", "shares"},
            {"[5]", "shares[0]"},
            {"[{\"participantId\":\"1-2-3-4-5\"}]", "shares[0].participantId"},
            {"[{\"participantId\":\"" + A + "\"},{\"participantId\":\"" + A + "\"}]", "shares"},
            {"[{\"participantId\":\"" + A + "\",\"amountMinor\":100}]", "shares"}};
        for (String[] pair : wrong) {
            assertThat(fields(() -> create(VALID.replace(shares, pair[0])))).as(pair[0]).containsExactly(pair[1]);
        }
        String fiftyOne = "[" + ("{\"participantId\":\"" + A + "\"},").repeat(50) + "{}]";
        assertThat(fields(() -> create(VALID.replace(shares, fiftyOne)))).containsExactly("shares");
        assertThat(fields(() -> create("{}"))).containsExactly("amountMinor", "category", "clientKey", "currency",
                "date", "description", "payerParticipantId", "shares", "splitMethod");
    }

    @Test
    void anExactSplitHasToAddUp() {
        String exact = VALID.replace("\"EQUAL\"", "\"EXACT\"")
                .replace("{\"participantId\":\"" + A + "\"}", "{\"participantId\":\"" + A + "\",\"amountMinor\":60}")
                .replace("{\"participantId\":\"" + B + "\"}", "{\"participantId\":\"" + B + "\",\"amountMinor\":40}");

        assertThat(create(exact).draft().shares()).extracting(Share::amountMinor).containsExactly(60L, 40L);
        assertThat(fields(() -> create(exact.replace(":40}", ":39}")))).containsExactly("shares");
        assertThat(fields(() -> create(exact.replace(":40}", ":40.0}")))).containsExactly("shares[1].amountMinor");
    }

    @Test
    void anUnreadableRepeatedTrailingOrOversizedBodyIsMalformed() {
        malformed(new byte[0]);
        malformed(bytes("[]"));
        malformed(bytes("null"));
        malformed(bytes(VALID + "{}"));
        malformed(bytes(VALID.replace("\"currency\":\"EUR\"", "\"currency\":\"EUR\",\"currency\":\"USD\"")));
        String padded = VALID.substring(0, VALID.length() - 1) + ",\"x\":\"";
        int room = ExpenseRequests.MAX_BODY_BYTES - bytes(padded).length - 2;
        assertThat(create(padded + "y".repeat(room) + "\"}")).isNotNull();
        malformed(bytes(padded + "y".repeat(room + 1) + "\"}"));
    }

    @Test
    void aReplacementNeedsAVersion() {
        assertThat(ExpenseRequests.replace(JSON, bytes("{\"version\":3," + VALID.substring(1))).version())
                .isEqualTo(3);
        for (String version : List.of("-1", "1.0", "\"1\"", "2147483648")) {
            assertThat(fields(() -> ExpenseRequests.replace(JSON,
                    bytes("{\"version\":" + version + "," + VALID.substring(1))))).as(version)
                    .containsExactly("version");
        }
        assertThat(fields(() -> ExpenseRequests.replace(JSON, bytes(VALID)))).containsExactly("version");
    }

    @Test
    void settingsAlwaysSayBothTheCurrencyAndTheBudget() {
        String seen = ",\"expected\":{\"currency\":\"EUR\",\"budgetMinor\":7}}";
        var settings = ExpenseRequests.settings(JSON, bytes("{\"currency\":\"JPY\",\"budgetMinor\":null" + seen));
        assertThat(settings.currency()).isEqualTo(TripCurrency.JPY);
        assertThat(settings.budgetMinor()).isNull();
        assertThat(settings.expectedCurrency()).isEqualTo(TripCurrency.EUR);
        assertThat(settings.expectedBudgetMinor()).isEqualTo(7L);
        for (String body : List.of("{\"currency\":\"EUR\"}", "{\"currency\":\"EUR\",\"budgetMinor\":0}",
                "{\"currency\":\"EUR\",\"budgetMinor\":1.5}", "{\"currency\":\"EUR\",\"budgetMinor\":\"5\"}",
                "{\"currency\":\"EUR\",\"budgetMinor\":100000000000}")) {
            String whole = body.substring(0, body.length() - 1) + seen;
            assertThat(fields(() -> ExpenseRequests.settings(JSON, bytes(whole)))).as(body)
                    .containsExactly("budgetMinor");
        }
        assertThat(fields(() -> ExpenseRequests.settings(JSON, bytes("{\"budgetMinor\":5" + seen))))
                .containsExactly("currency");
        String wanted = "{\"currency\":\"EUR\",\"budgetMinor\":5";
        for (String missing : List.of("}", ",\"expected\":null}", ",\"expected\":\"EUR\"}")) {
            assertThat(fields(() -> ExpenseRequests.settings(JSON, bytes(wanted + missing)))).as(missing)
                    .containsExactly("expected");
        }
        assertThat(fields(() -> ExpenseRequests.settings(JSON, bytes(wanted + ",\"expected\":{}}"))))
                .containsExactlyInAnyOrder("expected.budgetMinor", "expected.currency");
    }

    @Test
    void confirmedSimilarPaymentsAreOptionalIdsAndNotPartOfThePayment() {
        String body = "{\"clientKey\":\"" + UUID.randomUUID() + "\",\"currency\":\"EUR\",\"fromParticipantId\":\""
                + UUID.randomUUID() + "\",\"toParticipantId\":\"" + UUID.randomUUID()
                + "\",\"amountMinor\":5,\"date\":\"2027-05-02\"";
        var absent = ExpenseRequests.settlement(JSON, bytes(body + "}"));
        UUID seen = UUID.randomUUID();
        var named = ExpenseRequests.settlement(JSON, bytes(body + ",\"confirmedSimilarIds\":[\"" + seen + "\"]}"));

        assertThat(absent.confirmedSimilar()).isEmpty();
        assertThat(ExpenseRequests.settlement(JSON, bytes(body + ",\"confirmedSimilarIds\":null}")).confirmedSimilar())
                .isEmpty();
        assertThat(named.confirmedSimilar()).containsExactly(seen);
        assertThat(named.draft().fingerprint()).isEqualTo(absent.draft().fingerprint());
        String many = "[" + String.join(",", java.util.Collections.nCopies(501, "\"" + seen + "\"")) + "]";
        for (String wrong : List.of("\"x\"", "[\"x\"]", "[1]", "[null]", many)) {
            assertThat(fields(() -> ExpenseRequests.settlement(JSON,
                    bytes(body + ",\"confirmedSimilarIds\":" + wrong + "}")))).as(wrong)
                    .allMatch(field -> field.startsWith("confirmedSimilarIds"));
        }
    }
}
