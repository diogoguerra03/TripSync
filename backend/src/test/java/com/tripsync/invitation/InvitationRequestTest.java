package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** Exactly one identity, and the invite-only username input rules. Email parsing: {@link InvitationEmailsTest}. */
class InvitationRequestTest {

    private static final JsonMapper JSON = new JsonMapper();

    private static InvitationRequest parse(String json) {
        return InvitationRequest.parse(JSON, json.getBytes(StandardCharsets.UTF_8));
    }

    private static void assertFieldError(Runnable action, String field, String message) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ErrorResponseException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(400);
            assertThat(e.getBody().getProperties().get("errors").toString())
                    .isEqualTo("[" + java.util.Map.of("field", field, "message", message) + "]");
        });
    }

    @Test
    void exactlyOneIdentityIsKept() {
        assertThat(parse("{\"email\":\" A@B.co \"}")).isEqualTo(new InvitationRequest("a@b.co", null));
        assertThat(parse("{\"email\":\"a@b.co\",\"username\":null}")).isEqualTo(new InvitationRequest("a@b.co", null));
        assertThat(parse("{\"username\":\"Diogo\"}")).isEqualTo(new InvitationRequest(null, "Diogo"));
        assertThat(parse("{\"email\":null,\"username\":\"diogo\"}")).isEqualTo(new InvitationRequest(null, "diogo"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{\"email\":\"a@b.co\",\"username\":\"diogo\"}",
        "{\"email\":\"a@b.co\",\"username\":\"\"}",
        "{\"email\":\"\",\"username\":\"diogo\"}",
        "{\"email\":\"not-an-email\",\"username\":\"!!\"}"
    })
    void bothIdentitiesAreRejected(String body) {
        assertFieldError(() -> parse(body), "username", "must not be sent together with email");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"username\":null}", "{\"Username\":\"diogo\"}", "{\"inviteeUserId\":\"x\"}"})
    void neitherIdentityIsReportedOnEmail(String body) {
        assertFieldError(() -> parse(body), "email", "must not be blank");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"username\":5}", "{\"username\":true}", "{\"username\":[\"diogo\"]}",
        "{\"username\":{\"a\":1}}"})
    void aUsernameMustBeAString(String body) {
        assertFieldError(() -> parse(body), "username", "must be a string");
    }

    @ParameterizedTest
    @ValueSource(strings = {"diogo", "Diogo", "  Diogo  ", "@Diogo", " @Diogo ", "\t@DIOGO\n"})
    void trimsLowerCasesAndDropsOneLeadingAtSign(String raw) {
        assertThat(new InvitationRequest(null, raw).canonicalUsername()).isEqualTo("diogo");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "@", "@@diogo", "@ diogo", "di ogo", "diogo@", "ab", "_diogo", "diogo.",
        "di..ogo", "12345", "a%", "diog*", "diógo", "Kelvin", " diogo",
        "abcdefghijklmnopqrstuvwxyz12345"})
    void anythingElseIsAnInvalidUsername(String raw) {
        assertFieldError(() -> new InvitationRequest(null, raw).canonicalUsername(), "username",
                "must be a valid username");
    }

    @Test
    void toStringRevealsNeitherIdentity() {
        assertThat(parse("{\"username\":\"secretname\"}").toString()).doesNotContain("secretname");
        assertThat(parse("{\"email\":\"secret@b.co\"}").toString()).doesNotContain("secret");
    }
}
