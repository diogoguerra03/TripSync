package com.tripsync.user;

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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.SecurityConfig;
import com.tripsync.auth.VerificationThrottledException;
import com.tripsync.common.ApiExceptionHandler;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** HTTP contract of PUT /api/v1/me/username and the additive fields of /me (service mocked). */
@WebMvcTest(UserController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
@ExtendWith(OutputCaptureExtension.class)
class UsernameControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final Instant CREATED = Instant.parse("2026-01-02T03:04:05Z");
    private static final Instant CHANGED = Instant.parse("2026-03-01T00:00:00Z");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private UserService userService;

    @MockitoBean
    private UsernameService usernameService;

    private static RequestPostProcessor token() {
        return jwt().jwt(j -> j.subject(ME.toString()).claim("email", "me@example.com"));
    }

    private static User user(String username, Instant changedAt) {
        return TestUsers.withUsername(TestUsers.user(ME, "me@example.com", "Me", CREATED, CREATED), username, changedAt);
    }

    private ResultActions putUsername(String body) throws Exception {
        return mockMvc.perform(put("/api/v1/me/username").with(token()).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    // ---- authentication

    @Test
    void unauthenticatedIs401AndTheServiceIsNotReached() throws Exception {
        mockMvc.perform(put("/api/v1/me/username").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"bob\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(usernameService);
    }

    // ---- success

    @Test
    void firstClaimReturnsTheFullCurrentUserWithTheNewFields() throws Exception {
        when(usernameService.setUsername(any(), eq("bob"))).thenReturn(user("bob", null));

        putUsername("{\"username\":\"bob\"}")
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.id").value(ME.toString()))
                .andExpect(jsonPath("$.email").value("me@example.com"))
                .andExpect(jsonPath("$.displayName").value("Me"))
                .andExpect(jsonPath("$.createdAt").value("2026-01-02T03:04:05Z"))
                .andExpect(jsonPath("$.username").value("bob"))
                .andExpect(jsonPath("$.usernameRequired").value(false))
                .andExpect(jsonPath("$.usernameChangeableAt").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void renamedUserShowsChangeableAtThirtyDaysAfterTheRename() throws Exception {
        when(usernameService.setUsername(any(), eq("rob"))).thenReturn(user("rob", CHANGED));

        putUsername("{\"username\":\"rob\"}")
                .andExpect(jsonPath("$.username").value("rob"))
                .andExpect(jsonPath("$.usernameRequired").value(false))
                .andExpect(jsonPath("$.usernameChangeableAt").value("2026-03-31T00:00:00Z"));
    }

    // ---- GET /me additions

    @Test
    void meWithoutUsernameIsRequiredAndKeepsTheOldFields() throws Exception {
        when(userService.getOrProvision(any())).thenReturn(user(null, null));

        mockMvc.perform(get("/api/v1/me").with(token()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(ME.toString()))
                .andExpect(jsonPath("$.email").value("me@example.com"))
                .andExpect(jsonPath("$.displayName").value("Me"))
                .andExpect(jsonPath("$.createdAt").value("2026-01-02T03:04:05Z"))
                .andExpect(jsonPath("$.updatedAt").doesNotExist())
                .andExpect(jsonPath("$.username").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(jsonPath("$.usernameRequired").value(true))
                .andExpect(jsonPath("$.usernameChangeableAt").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void meChangeableAtMayBeInThePastAndIsNotClamped() throws Exception {
        when(userService.getOrProvision(any())).thenReturn(user("rob", Instant.parse("2020-01-01T00:00:00Z")));

        mockMvc.perform(get("/api/v1/me").with(token()))
                .andExpect(jsonPath("$.username").value("rob"))
                .andExpect(jsonPath("$.usernameRequired").value(false))
                .andExpect(jsonPath("$.usernameChangeableAt").value("2020-01-31T00:00:00Z"));
    }

    // ---- body strictness

    @Test
    void unknownPropertiesAreRejectedWithoutEchoingThem() throws Exception {
        putUsername("{\"username\":\"bob\",\"id\":\"" + UUID.randomUUID() + "\",\"secretField\":\"leak\"}")
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(content().string(not(containsString("secretField"))))
                .andExpect(content().string(not(containsString("leak"))));
        verifyNoInteractions(usernameService);
    }

    @Test
    void emptyBodyObjectReachesTheServiceAsMissingUsername() throws Exception {
        when(usernameService.setUsername(any(), eq(null)))
                .thenThrow(UsernameProblemException.invalid(Usernames.Violation.MISSING));

        putUsername("{}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("username"))
                .andExpect(jsonPath("$.errors[0].message").value("is required"));
    }

    @Test
    void nonStringUsernameIsRejectedAsMustBeAString() throws Exception {
        putUsername("{\"username\":123}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("username"))
                .andExpect(jsonPath("$.errors[0].message").value("must be a string"));
        putUsername("{\"username\":true}").andExpect(status().isBadRequest());
        putUsername("{\"username\":[\"bob\"]}").andExpect(status().isBadRequest());
        verifyNoInteractions(usernameService);
    }

    @Test
    void malformedJsonIsGeneric400AndNeverEchoed() throws Exception {
        putUsername("{\"username\":\"sensitive.handle\"").andExpect(status().isBadRequest())
                .andExpect(content().string(not(containsString("sensitive"))));
        verify(usernameService, never()).setUsername(any(), any());
    }

    // ---- error mapping

    @Test
    void validationErrorUsesTheExistingShapeAndNeverEchoesTheInput(CapturedOutput output) throws Exception {
        when(usernameService.setUsername(any(), eq("bad nameé")))
                .thenThrow(UsernameProblemException.invalid(Usernames.Violation.ILLEGAL_CHARACTERS));

        putUsername("{\"username\":\"bad name\\u00e9\"}").andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.errors[0].field").value("username"))
                .andExpect(jsonPath("$.errors[0].message").value("may only contain the letters a-z, digits, '.' and '_'"))
                .andExpect(content().string(not(containsString("bad name"))));
        org.assertj.core.api.Assertions.assertThat(output.getAll()).doesNotContain("bad name");
    }

    @Test
    void cooldownIs409WithNextChangeAtAndNoRetryAfter() throws Exception {
        when(usernameService.setUsername(any(), any()))
                .thenThrow(UsernameProblemException.cooldown(Instant.parse("2026-04-01T00:00:00Z")));

        putUsername("{\"username\":\"rob\"}").andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("username_change_cooldown"))
                .andExpect(jsonPath("$.nextChangeAt").value("2026-04-01T00:00:00Z"))
                .andExpect(header().doesNotExist("Retry-After"));
    }

    @Test
    void unavailableIs409WithoutAnyOwnerData() throws Exception {
        when(usernameService.setUsername(any(), any())).thenThrow(UsernameProblemException.unavailable());

        putUsername("{\"username\":\"rob\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("username_unavailable"))
                .andExpect(jsonPath("$.nextChangeAt").doesNotExist());
    }

    @Test
    void usernameThrottleIs429WithRetryAfterAndItsOwnCode() throws Exception {
        when(usernameService.setUsername(any(), any())).thenThrow(new UsernameThrottledException(17));

        putUsername("{\"username\":\"rob\"}").andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "17"))
                .andExpect(jsonPath("$.code").value("username_throttled"));
    }

    @Test
    void verificationThrottleStaysDistinct() throws Exception {
        when(usernameService.setUsername(any(), any())).thenThrow(new VerificationThrottledException(5));

        putUsername("{\"username\":\"rob\"}").andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "5"))
                .andExpect(jsonPath("$.code").value("verification_throttled"));
    }

    @Test
    void emailNotVerifiedIs403() throws Exception {
        when(usernameService.setUsername(any(), any()))
                .thenThrow(new EmailVerificationException(EmailVerificationException.Reason.NOT_VERIFIED));

        putUsername("{\"username\":\"rob\"}").andExpect(status().isForbidden());
    }
}
