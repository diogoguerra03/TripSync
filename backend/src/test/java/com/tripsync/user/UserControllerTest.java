package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest(UserController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
@ExtendWith(OutputCaptureExtension.class)
class UserControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID OTHER = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final Instant CREATED = Instant.parse("2026-01-02T03:04:05Z");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private UserService userService;

    @MockitoBean
    private UsernameService usernameService;

    private static RequestPostProcessor token(UUID sub, String email) {
        return jwt().jwt(j -> j.subject(sub.toString()).claim("email", email));
    }

    private static User user(UUID id, String email, String name) {
        return TestUsers.user(id, email, name, CREATED, CREATED);
    }

    // ---- unauthenticated

    @Test
    void unauthenticatedGetIs401Problem() throws Exception {
        mockMvc.perform(get("/api/v1/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(userService);
    }

    @Test
    void unauthenticatedPatchIs401Problem() throws Exception {
        mockMvc.perform(patch("/api/v1/me").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"displayName\":\"X\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(userService);
    }

    // ---- GET

    @Test
    void getReturnsProfileForJwtSubjectOnly() throws Exception {
        when(userService.getOrProvision(any())).thenReturn(user(ME, "me@example.com", "Me"));

        mockMvc.perform(get("/api/v1/me").param("id", OTHER.toString()).param("email", "evil@example.com")
                        .with(token(ME, "me@example.com")))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.id").value(ME.toString()))
                .andExpect(jsonPath("$.email").value("me@example.com"))
                .andExpect(jsonPath("$.displayName").value("Me"))
                .andExpect(jsonPath("$.createdAt").value("2026-01-02T03:04:05Z"))
                .andExpect(jsonPath("$.updatedAt").doesNotExist());

        ArgumentCaptor<CurrentIdentity> captor = ArgumentCaptor.forClass(CurrentIdentity.class);
        verify(userService).getOrProvision(captor.capture());
        assertThat(captor.getValue().id()).isEqualTo(ME);
        assertThat(captor.getValue().email()).isEqualTo("me@example.com");
    }

    @Test
    void differentTokensOperateOnTheirOwnSubjectOnly() throws Exception {
        when(userService.getOrProvision(any())).thenAnswer(i -> {
            CurrentIdentity who = i.getArgument(0);
            return user(who.id(), who.email(), "N");
        });

        mockMvc.perform(get("/api/v1/me").with(token(ME, "me@example.com")))
                .andExpect(jsonPath("$.id").value(ME.toString()));
        mockMvc.perform(get("/api/v1/me").with(token(OTHER, "other@example.com")))
                .andExpect(jsonPath("$.id").value(OTHER.toString()));

        ArgumentCaptor<CurrentIdentity> captor = ArgumentCaptor.forClass(CurrentIdentity.class);
        verify(userService, org.mockito.Mockito.times(2)).getOrProvision(captor.capture());
        assertThat(captor.getAllValues()).extracting(CurrentIdentity::id).containsExactly(ME, OTHER);
    }

    @ParameterizedTest
    @ValueSource(strings = {"not-a-uuid", "", "1234"})
    void malformedSubjectIs401WithoutLeakingClaims(String sub) throws Exception {
        mockMvc.perform(get("/api/v1/me")
                        .with(jwt().jwt(j -> j.subject(sub).claim("email", "me@example.com"))))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Authentication is required or the token is invalid."))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("me@example.com"))));
        verifyNoInteractions(userService);
    }

    @Test
    void missingSubjectIs401() throws Exception {
        mockMvc.perform(get("/api/v1/me")
                        .with(jwt().jwt(j -> j.claims(c -> c.remove("sub")).claim("email", "me@example.com"))))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(userService);
    }

    @Test
    void missingEmailIs401() throws Exception {
        mockMvc.perform(get("/api/v1/me").with(jwt().jwt(j -> j.subject(ME.toString()))))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(userService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   "})
    void blankEmailIs401(String email) throws Exception {
        mockMvc.perform(get("/api/v1/me").with(token(ME, email)))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(userService);
    }

    @Test
    void invalidIdentityOnPatchIs401() throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, " ")).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"displayName\":\"X\"}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(userService);
    }

    // ---- PATCH

    @Test
    void patchTrimsAndReturnsUpdatedProfile() throws Exception {
        when(userService.updateDisplayName(any(), eq("New Name")))
                .thenReturn(user(ME, "me@example.com", "New Name"));

        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"displayName\":\"  New Name \"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.displayName").value("New Name"))
                .andExpect(jsonPath("$.id").value(ME.toString()));
    }

    @Test
    void patchIgnoresIdAndEmailInBodyAndParams() throws Exception {
        when(userService.updateDisplayName(any(), any())).thenReturn(user(ME, "me@example.com", "Zed"));

        mockMvc.perform(patch("/api/v1/me").param("id", OTHER.toString()).with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"" + OTHER + "\",\"email\":\"evil@example.com\",\"displayName\":\"Zed\"}"))
                .andExpect(status().isOk());

        ArgumentCaptor<CurrentIdentity> captor = ArgumentCaptor.forClass(CurrentIdentity.class);
        verify(userService).updateDisplayName(captor.capture(), eq("Zed"));
        assertThat(captor.getValue().id()).isEqualTo(ME);
        assertThat(captor.getValue().email()).isEqualTo("me@example.com");
    }

    @Test
    void patchOnlyEverUsesTheTokenSubject() throws Exception {
        when(userService.updateDisplayName(any(), any())).thenReturn(user(ME, "a@example.com", "A"));

        for (UUID sub : new UUID[] {ME, OTHER}) {
            mockMvc.perform(patch("/api/v1/me").with(token(sub, sub + "@example.com"))
                    .contentType(MediaType.APPLICATION_JSON).content("{\"displayName\":\"A\"}"));
        }

        ArgumentCaptor<CurrentIdentity> captor = ArgumentCaptor.forClass(CurrentIdentity.class);
        verify(userService, org.mockito.Mockito.times(2)).updateDisplayName(captor.capture(), eq("A"));
        assertThat(captor.getAllValues()).extracting(CurrentIdentity::id).containsExactly(ME, OTHER);
    }

    @Test
    void patchAcceptsExactly100Characters() throws Exception {
        String name = "a".repeat(100);
        when(userService.updateDisplayName(any(), eq(name))).thenReturn(user(ME, "me@example.com", name));

        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"displayName\":\"" + name + "\"}"))
                .andExpect(status().isOk());
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{\"displayName\":\"\"}",
        "{\"displayName\":\"    \"}",
        "{\"displayName\":null}",
        "{}",
        "{\"displayName\":123}",
        "{\"displayName\":true}",
        "{\"displayName\":[\"a\"]}",
        "{\"displayName\":{\"a\":1}}",
        "{\"displayName\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"}",
        "{not json",
        ""
    })
    void invalidPatchBodyIs400Problem(String body) throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("Exception"))));
        verify(userService, never()).updateDisplayName(any(), any());
    }

    @Test
    void wrongJsonTypeNamesTheFieldWithoutEchoingTheValue() throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"displayName\":123456}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("displayName"))
                .andExpect(jsonPath("$.errors[0].message").value("must be a string"))
                .andExpect(content().string(not(containsString("123456"))));
    }

    @Test
    void validationErrorReportsFieldOnly() throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"displayName\":\"  \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("displayName"));
    }

    // ---- display name rules through the endpoint

    /** JSON body with every non printable-ASCII char written as a \\uXXXX escape (exact UTF-16 units). */
    private static String body(String name) {
        StringBuilder sb = new StringBuilder("{\"displayName\":\"");
        for (char c : name.toCharArray()) {
            if (c < 0x20 || c > 0x7e || c == '"' || c == '\\') {
                sb.append(String.format("\\u%04x", (int) c));
            } else {
                sb.append(c);
            }
        }
        return sb.append("\"}").toString();
    }

    @ParameterizedTest(name = "accepted: {0}")
    @MethodSource("com.tripsync.user.NameSamples#valid")
    void patchAcceptsValidUnicodeNames(String label, String name) throws Exception {
        when(userService.updateDisplayName(any(), eq(name))).thenReturn(user(ME, "me@example.com", name));

        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body(name)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.displayName").value(name));
        verify(userService).updateDisplayName(any(), eq(name));
    }

    @ParameterizedTest(name = "rejected: {0}")
    @MethodSource("com.tripsync.user.NameSamples#invalid")
    void patchRejectsInvalidNamesWith400Problem(String label, String name) throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body(name)))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.errors[0].field").value("displayName"))
                .andExpect(jsonPath("$.errors[0].message").isString());
        verify(userService, never()).updateDisplayName(any(), any());
    }

    @Test
    void patchRejectsJoinerInHanAndAcceptsItInPersian() throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body("漢\u200d漢")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("displayName"))
                .andExpect(jsonPath("$.errors[0].message").value(DisplayNames.NOT_ALLOWED));
        verify(userService, never()).updateDisplayName(any(), any());

        String persian = "علی\u200cاصغر";
        when(userService.updateDisplayName(any(), eq(persian))).thenReturn(user(ME, "me@example.com", persian));
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body(persian)))
                .andExpect(status().isOk());
    }

    @Test
    void tooLongAndInvalidMessagesDiffer() throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body("a".repeat(101))))
                .andExpect(jsonPath("$.errors[0].message").value(DisplayNames.TOO_LONG));
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body("A\u0000B")))
                .andExpect(jsonPath("$.errors[0].message").value(DisplayNames.NOT_ALLOWED));
    }

    @Test
    void patchStripsBeforeValidating() throws Exception {
        when(userService.updateDisplayName(any(), eq("Ana"))).thenReturn(user(ME, "me@example.com", "Ana"));
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body(" \t Ana \n")))
                .andExpect(status().isOk());
    }

    @Test
    void patchNormalisesNonBreakingSpacesAndStoresTheNormalisedName() throws Exception {
        when(userService.updateDisplayName(any(), eq("José Silva")))
                .thenReturn(user(ME, "me@example.com", "José Silva"));
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body(" José\u00a0Silva\u00a0 ")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.displayName").value("José Silva"));
        verify(userService).updateDisplayName(any(), eq("José Silva"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"\u00a0", "\u00a0\u00a0\u00a0", "\u202f\u3000\u2003"})
    void patchOfOnlyNonAsciiSpacesIs400Blank(String spaces) throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content(body(spaces)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("displayName"))
                .andExpect(jsonPath("$.errors[0].message").value("must not be blank"));
        verify(userService, never()).updateDisplayName(any(), any());
    }

    // ---- email claim length

    @Test
    void emailOfExactly320CharsIsAccepted() throws Exception {
        String email = "a".repeat(320 - "@example.com".length()) + "@example.com";
        when(userService.getOrProvision(any())).thenReturn(user(ME, email, "A"));
        mockMvc.perform(get("/api/v1/me").with(token(ME, email))).andExpect(status().isOk());
    }

    @Test
    void emailOf321CharsIs401() throws Exception {
        String email = "a".repeat(321 - "@example.com".length()) + "@example.com";
        mockMvc.perform(get("/api/v1/me").with(token(ME, email)))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(userService);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "josé@exemplo.pt", "李雷@例え.テスト", "user@münchen.de",
        "user@xn--mnchen-3ya.de", "مريم@مثال.إختبار",
        "😀@example.com", "a+tag@example.com"})
    void plausibleUnicodeAndIdnEmailsDoNotCrash(String email) throws Exception {
        when(userService.getOrProvision(any())).thenReturn(user(ME, email, "A"));
        mockMvc.perform(get("/api/v1/me").with(token(ME, email))).andExpect(status().isOk());
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "a\u0000b@example.com", "a\ud83d@example.com", "a\u200bb@example.com", "a\u202eb@example.com",
        "a\ufeffb@example.com", "a\u200db@example.com", "a\u2066b@example.com", "a@exam\u00adple.com"})
    void emailWithControlSurrogateOrFormatCharacterIs401(String email) throws Exception {
        mockMvc.perform(get("/api/v1/me").with(token(ME, email)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.detail").value("Authentication is required or the token is invalid."));
        verifyNoInteractions(userService);
    }

    // ---- framework errors keep the problem+json shape

    @Test
    void patchWithoutContentTypeIs415Problem() throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com")).content("{\"displayName\":\"X\"}"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(415));
        verifyNoInteractions(userService);
    }

    @Test
    void patchWithWrongContentTypeIs415Problem() throws Exception {
        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.TEXT_PLAIN).content("{\"displayName\":\"X\"}"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(userService);
    }

    @Test
    void postIs405Problem() throws Exception {
        mockMvc.perform(post("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(405));
        verifyNoInteractions(userService);
    }

    /** Authenticated request to an unmapped path: NoResourceFoundException is rendered as 404 problem+json. */
    @Test
    void unknownAuthenticatedPathIs404Problem() throws Exception {
        mockMvc.perform(get("/api/v1/does-not-exist").with(token(ME, "me@example.com")))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(404));
    }

    @Test
    void unknownPathWithoutTokenIs401NotA404() throws Exception {
        mockMvc.perform(get("/api/v1/does-not-exist")).andExpect(status().isUnauthorized());
    }

    // ---- unexpected failures

    @Test
    void unexpectedServiceFailureIs500ProblemWithoutLeaks(CapturedOutput output) throws Exception {
        when(userService.getOrProvision(any()))
                .thenThrow(new IllegalStateException("jdbc:postgresql://secret-host SQL leak me@example.com"));

        mockMvc.perform(get("/api/v1/me").with(token(ME, "me@example.com")))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Internal Server Error"))
                .andExpect(jsonPath("$.status").value(500))
                .andExpect(content().string(not(containsString("secret-host"))))
                .andExpect(content().string(not(containsString("IllegalStateException"))))
                .andExpect(content().string(not(containsString("me@example.com"))));
        assertThat(output.getAll()).doesNotContain("secret-host", "leak me@example.com");
    }

    @Test
    void unexpectedFailureOnPatchIs500() throws Exception {
        when(userService.updateDisplayName(any(), any())).thenThrow(new RuntimeException("boom"));

        mockMvc.perform(patch("/api/v1/me").with(token(ME, "me@example.com"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"displayName\":\"X\"}"))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(content().string(not(containsString("boom"))));
    }

    @Test
    void invalidIdentityStillYieldsTheGeneric401NotA500() throws Exception {
        mockMvc.perform(get("/api/v1/me").with(jwt().jwt(j -> j.subject("nope").claim("email", "me@example.com"))))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer"))
                .andExpect(jsonPath("$.detail").value("Authentication is required or the token is invalid."));
    }
}
