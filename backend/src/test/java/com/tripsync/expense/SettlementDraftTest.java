package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** What may be recorded as a payment, how a body is read, and the creation fingerprint. */
class SettlementDraftTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final UUID FROM = UUID.fromString("00000000-0000-4000-8000-00000000000a");
    private static final UUID TO = UUID.fromString("00000000-0000-4000-8000-00000000000b");
    private static final UUID KEY = UUID.fromString("00000000-0000-4000-8000-0000000000ff");
    private static final LocalDate DAY = LocalDate.of(2027, 5, 3);

    private static SettlementDraft draft(long amount, String note) {
        return SettlementDraft.of(TripCurrency.EUR, FROM, TO, amount, DAY, note);
    }

    @Test
    void anAmountIsFromOneUnitToTheLargestAndTheNoteIsTidied() {
        assertThat(draft(1, null).amountMinor()).isEqualTo(1);
        assertThat(draft(ExpenseLimits.MAX_AMOUNT, "  \r\n ").note()).isNull();
        assertThat(draft(5, "  cash\r\nat the door ").note()).isEqualTo("cash\nat the door");
        assertThat(draft(5, "x".repeat(200)).note()).hasSize(200);
        for (long wrong : new long[] {0, -1, ExpenseLimits.MAX_AMOUNT + 1}) {
            assertThatThrownBy(() -> draft(wrong, null)).isInstanceOf(ExpenseRuleException.class);
        }
        assertThatThrownBy(() -> draft(5, "x".repeat(201))).isInstanceOf(ExpenseRuleException.class);
        assertThatThrownBy(() -> SettlementDraft.of(TripCurrency.EUR, FROM, FROM, 5, DAY, null))
                .isInstanceOf(ExpenseRuleException.class);
    }

    @Test
    void theFingerprintIsOfTheRequestHoweverItWasWritten() {
        String first = draft(10, "cash").fingerprint();
        assertThat(first).matches("[0-9a-f]{64}").isEqualTo(draft(10, " cash ").fingerprint());
        assertThat(List.of(
                draft(11, "cash").fingerprint(),
                draft(10, null).fingerprint(),
                draft(10, "other").fingerprint(),
                SettlementDraft.of(TripCurrency.USD, FROM, TO, 10, DAY, "cash").fingerprint(),
                SettlementDraft.of(TripCurrency.EUR, TO, FROM, 10, DAY, "cash").fingerprint(),
                SettlementDraft.of(TripCurrency.EUR, FROM, TO, 10, DAY.plusDays(1), "cash").fingerprint()))
                .doesNotContain(first).doesNotHaveDuplicates();
        // Stored with each record: the canonical form must not change unnoticed.
        assertThat(first).isEqualTo(sha256("settlement-v1|3:EUR|36:" + FROM + "|36:" + TO + "|2:10|10:2027-05-03"
                + "|4:cash"));
    }

    private static String sha256(String text) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static ExpenseRequests.NewSettlement parse(String body) {
        return ExpenseRequests.settlement(JSON, body.getBytes(StandardCharsets.UTF_8));
    }

    private static String body(String amount, String from, String to, String rest) {
        return "{\"clientKey\":\"" + KEY + "\",\"currency\":\"EUR\",\"fromParticipantId\":\"" + from
                + "\",\"toParticipantId\":\"" + to + "\",\"amountMinor\":" + amount
                + ",\"date\":\"2027-05-03\"" + rest + "}";
    }

    @SuppressWarnings("unchecked")
    private static List<String> refusedFields(String body) {
        try {
            parse(body);
        } catch (ErrorResponseException e) {
            var properties = e.getBody().getProperties();
            var errors = properties == null ? null : (List<Map<String, String>>) properties.get("errors");
            return errors == null ? List.of() : errors.stream().map(error -> error.get("field")).toList();
        }
        throw new AssertionError("accepted");
    }

    @Test
    void aBodyIsReadStrictlyAndUnknownPropertiesAreIgnored() {
        var read = parse(body("10", FROM.toString(), TO.toString(),
                ",\"note\":null,\"id\":\"x\",\"createdByUserId\":\"y\""));
        assertThat(read.clientKey()).isEqualTo(KEY);
        assertThat(read.draft()).isEqualTo(draft(10, null));
        assertThat(read.toString()).isEqualTo("NewSettlement[redacted]").doesNotContain(KEY.toString());

        assertThat(refusedFields("{}")).containsExactly("amountMinor", "clientKey", "currency", "date",
                "fromParticipantId", "toParticipantId");
        assertThat(refusedFields(body("10", FROM.toString(), FROM.toString(), ""))).containsExactly("toParticipantId");
        assertThat(refusedFields(body("10", "1-2-3-4-5", TO.toString(), ""))).containsExactly("fromParticipantId");
        assertThat(refusedFields(body("10", FROM.toString(), TO.toString(), ",\"note\":\"" + "x".repeat(201) + "\"")))
                .containsExactly("note");
        assertThat(refusedFields(body("10", FROM.toString(), TO.toString(), ",\"note\":5")))
                .containsExactly("note");
        // Malformed bodies carry no field errors.
        assertThat(refusedFields("[1]")).isEmpty();
        assertThat(refusedFields(body("10", FROM.toString(), TO.toString(), ",\"currency\":\"EUR\""))).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"0", "-1", "100000000000", "1.5", "1e3", "\"100\"", "null", "9223372036854775808"})
    void anAmountThatIsNotAPositiveBoundedIntegerIsRefused(String amount) {
        assertThat(refusedFields(body(amount, FROM.toString(), TO.toString(), ""))).containsExactly("amountMinor");
    }
}
