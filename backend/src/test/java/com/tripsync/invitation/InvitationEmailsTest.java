package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.text.Normalizer;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

class InvitationEmailsTest {

    private static final JsonMapper JSON = new JsonMapper();

    private static String fromJson(String json) {
        return InvitationRequest.parse(JSON, json == null ? null : json.getBytes(java.nio.charset.StandardCharsets.UTF_8))
                .email();
    }

    private static String quoted(String s) {
        return JSON.writeValueAsString(Map.of("email", s));
    }

    // ---- normalization

    @Test
    void trimsLowerCasesAndComposesToNfc() {
        assertThat(fromJson(quoted("  Alice.Smith@Example.COM  "))).isEqualTo("alice.smith@example.com");
        String decomposed = "jose\u0301@example.com"; // e + combining acute
        String normalized = fromJson(quoted(decomposed));
        assertThat(normalized).isEqualTo("jos\u00e9@example.com");
        assertThat(Normalizer.isNormalized(normalized, Normalizer.Form.NFC)).isTrue();
        assertThat(fromJson(quoted("J\u00d3S\u00c9@EXAMPLE.com"))).isEqualTo("j\u00f3s\u00e9@example.com");
    }

    @Test
    void lowerCasingIsLocaleIndependent() {
        java.util.Locale previous = java.util.Locale.getDefault();
        try {
            java.util.Locale.setDefault(java.util.Locale.forLanguageTag("tr-TR"));
            assertThat(fromJson(quoted("INFO@EXAMPLE.COM"))).isEqualTo("info@example.com"); // not "\u0131nfo"
        } finally {
            java.util.Locale.setDefault(previous);
        }
    }

    @Test
    void sameAddressInDifferentSpellingsNormalizesToTheSameValue() {
        assertThat(InvitationEmails.normalize("A@B.com")).isEqualTo(InvitationEmails.normalize(" a@b.COM "));
    }

    @Test
    void aMaximumLengthEmailIsAccepted() {
        String email = "a@" + "b".repeat(318);
        assertThat(email).hasSize(320);
        assertThat(InvitationEmails.normalize(email)).isEqualTo(email);
    }

    // ---- rejections

    @ParameterizedTest
    @ValueSource(strings = {
            "", "   ", "plain", "a@", "@b.com", "a@@b.com", "a@b@c.com", "a b@c.com", "a@b .com", "a\t@c.com",
            "a\n@c.com", "a\u00a0@c.com", "a@c\u3000.com", "a\u200b@c.com", "a@c.com\u202e", "a\u0000@c.com",
            "a\u2028@c.com", "\ud800@c.com", "a\u0085@c.com",
            "alice\uff20example.com", // full-width commercial at is not an '@'
    })
    void rejectsUnusableEmailsWithAGenericMessageThatDoesNotEchoTheInput(String raw) {
        assertThatThrownBy(() -> InvitationEmails.normalize(raw)).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            String problem = e.getBody().getDetail() + e.getBody().getProperties();
            assertThat(problem).contains("email");
            if (!raw.isBlank()) {
                assertThat(problem).doesNotContain(raw.strip());
            }
        });
    }

    @Test
    void rejectsTooLongEmails() {
        for (String email : new String[] {"a@" + "b".repeat(319), "a@" + "b".repeat(5000), "a".repeat(321) + "@b.c"}) {
            assertThatThrownBy(() -> InvitationEmails.normalize(email)).isInstanceOfSatisfying(ErrorResponseException.class,
                    e -> assertThat(e.getBody().getProperties().toString()).contains("at most 320"));
        }
    }

    @Test
    void bodyMustBeAJsonObjectWithAStringEmail() {
        for (String body : new String[] {null, "", "not json", "[]", "\"a@b.com\"", "42", "null", "{", "{\"email\":\"a@b.com\"",
                "x".repeat(9000)}) {
            assertThatThrownBy(() -> fromJson(body)).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(e.getBody().getDetail()).isEqualTo("Malformed request body.");
            });
        }
        for (String body : new String[] {"{}", "{\"email\":null}", "{\"Email\":\"a@b.com\"}", "{\"mail\":\"a@b.com\"}"}) {
            assertThatThrownBy(() -> fromJson(body)).isInstanceOfSatisfying(ErrorResponseException.class, e ->
                    assertThat(e.getBody().getProperties().get("errors").toString()).contains("field=email", "must not be blank"));
        }
        for (String body : new String[] {"{\"email\":5}", "{\"email\":true}", "{\"email\":[\"a@b.com\"]}",
                "{\"email\":{\"a\":\"b\"}}"}) {
            assertThatThrownBy(() -> fromJson(body)).isInstanceOfSatisfying(ErrorResponseException.class, e ->
                    assertThat(e.getBody().getProperties().get("errors").toString()).contains("field=email", "must be a string"));
        }
    }

    @Test
    void trailingTokensAfterTheFirstJsonValueAreMalformed() {
        for (String body : new String[] {"{\"email\":\"a@b.co\"} garbage", "{\"email\":\"a@b.co\"}{\"x\":1}",
                "{\"email\":\"a@b.co\"} {\"email\":\"c@d.co\"}", "{\"email\":\"a@b.co\"}]", "{\"email\":\"a@b.co\"},"}) {
            assertMalformed(body);
        }
        assertThat(fromJson("  {\"email\":\"a@b.co\"} \n ")).isEqualTo("a@b.co"); // trailing whitespace is fine
    }

    @Test
    void aRepeatedKeyIsAmbiguousAndMalformedWhateverItsValues() {
        for (String body : new String[] {"{\"email\":\"a@b.co\",\"email\":\"c@d.co\"}",
                "{\"email\":\"a@b.co\",\"email\":\"a@b.co\"}", "{\"email\":\"a@b.co\",\"x\":1,\"email\":null}",
                "{\"email\":5,\"email\":\"a@b.co\"}"}) {
            assertMalformed(body);
        }
        // documented limitation: the check is global to the object, so a repeated unknown key is rejected too
        assertMalformed("{\"email\":\"a@b.co\",\"x\":1,\"x\":2}");
        // distinct keys, including unknown ones and a different case of "email", are still fine
        assertThat(fromJson("{\"email\":\"a@b.co\",\"Email\":\"c@d.co\",\"x\":1,\"y\":1}")).isEqualTo("a@b.co");
    }

    @Test
    void nonObjectRootsEmptyAndOversizedBodiesAreMalformedAndNeverEchoed() {
        for (String body : new String[] {"[]", "[{\"email\":\"a@b.co\"}]", "\"a@b.co\"", "7", "true", "null", "", "   "}) {
            assertMalformed(body);
        }
        String padding = " ".repeat(InvitationEmails.MAX_BODY_BYTES);
        assertMalformed("{\"email\":\"a@b.co\"}" + padding); // valid JSON, over the bound
        assertThat(fromJson("{\"email\":\"a@b.co\"}" + " ".repeat(InvitationEmails.MAX_BODY_BYTES - 18))).isEqualTo("a@b.co");
    }

    private static void assertMalformed(String body) {
        assertThatThrownBy(() -> fromJson(body)).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(e.getBody().getDetail()).isEqualTo("Malformed request body.");
            assertThat(e.getBody().getProperties()).isNull(); // no field errors, nothing from the input
            assertThat(String.valueOf(e.getMessage())).doesNotContain("a@b.co", "c@d.co", "garbage");
        });
    }

    @Test
    void unknownKeysAreIgnored() {
        assertThat(fromJson("{\"email\":\"a@b.com\",\"invitedBy\":\"x\",\"ownerId\":1,\"status\":\"ACCEPTED\",\"tripId\":[]}"))
                .isEqualTo("a@b.com");
    }

    @Test
    void lookAlikeLettersFromOtherScriptsAreDistinctAddresses() {
        String cyrillicA = "\u0430lice@example.com";
        assertThat(InvitationEmails.normalize(cyrillicA)).isEqualTo(cyrillicA).isNotEqualTo("alice@example.com");
    }

    @Test
    void limitsAreTheDocumentedOnes() {
        assertThat(InvitationLimits.TTL_DAYS).isEqualTo(7);
        assertThat(InvitationLimits.MAX_PENDING).isEqualTo(20);
        assertThat(InvitationLimits.MAX_SENDS_PER_HOUR).isEqualTo(30);
        assertThat(InvitationLimits.MAX_MEMBERS).isEqualTo(50);
        assertThat(InvitationLimits.LIST_LIMIT).isEqualTo(100);
    }
}
