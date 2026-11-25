package com.tripsync.invitation;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.web.ErrorResponseException;

/** Status codes, headers and problem+json shapes of the owner endpoints; the rules are in the service tests. */
@WebMvcTest(InvitationController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
class InvitationControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID INV = UUID.fromString("44444444-4444-4444-4444-444444444444");
    private static final String EMAIL = "secret.invitee@example.com";
    private static final String BASE = "/api/v1/trips/" + TRIP + "/invitations";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private InvitationService service;

    private static RequestPostProcessor token() {
        return jwt().jwt(j -> j.subject(ME.toString()).claim("email", "me@example.com"));
    }

    private static Invitation invitation(InvitationStatus effective) {
        Instant t = Instant.parse("2030-01-01T00:00:00Z");
        return new Invitation(INV, TRIP, EMAIL, null, null, effective, InvitationStatus.PENDING, t, t, t.plusSeconds(7 * 86400));
    }

    private ResultActions problem(ResultActions result, int status) throws Exception {
        return result.andExpect(status().is(status))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(status))
                .andExpect(content().string(not(containsString(EMAIL))))
                .andExpect(content().string(not(containsString(TRIP.toString()))))
                .andExpect(content().string(not(containsString("Exception"))));
    }

    @Test
    void unauthenticatedRequestsAre401WithoutTouchingTheService() throws Exception {
        for (var request : List.of(post(BASE).content("{}").contentType(MediaType.APPLICATION_JSON), get(BASE), delete(BASE + "/" + INV))) {
            mockMvc.perform(request).andExpect(status().isUnauthorized())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        }
        verifyNoInteractions(service);
    }

    @Test
    void createReturns201WithLocationAndTheInvitationAndHandsTheRawBodyToTheService() throws Exception {
        when(service.create(any(), eq(TRIP), any())).thenReturn(invitation(InvitationStatus.PENDING));

        mockMvc.perform(post(BASE).with(token()).contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"" + EMAIL + "\"}"))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "/api/v1/trips/" + TRIP + "/invitations/" + INV))
                .andExpect(jsonPath("$.id").value(INV.toString()))
                .andExpect(jsonPath("$.tripId").value(TRIP.toString()))
                .andExpect(jsonPath("$.inviteeEmail").value(EMAIL))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.createdAt").value("2030-01-01T00:00:00Z"))
                .andExpect(jsonPath("$.lastSentAt").value("2030-01-01T00:00:00Z"))
                .andExpect(jsonPath("$.expiresAt").value("2030-01-08T00:00:00Z"))
                .andExpect(jsonPath("$.invitedBy").doesNotExist())
                .andExpect(jsonPath("$.token").doesNotExist());
        verify(service).create(any(), eq(TRIP), eq(("{\"email\":\"" + EMAIL + "\"}").getBytes()));
    }

    @Test
    void aBadTripIdIsAGeneric400BeforeTheServiceIsCalled() throws Exception {
        for (String id : new String[] {"nope", "3-3-3-3-3", "33333333-3333-3333-3333-33333333333", "33333333333333333333333333333333"}) {
            mockMvc.perform(post("/api/v1/trips/" + id + "/invitations").with(token()).contentType(MediaType.APPLICATION_JSON)
                    .content("{}")).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Invalid trip id."));
            mockMvc.perform(get("/api/v1/trips/" + id + "/invitations").with(token()))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Invalid trip id."));
        }
        mockMvc.perform(delete("/api/v1/trips/" + TRIP + "/invitations/nope").with(token()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Invalid invitation id."))
                .andExpect(content().string(not(containsString("nope"))));
        mockMvc.perform(delete("/api/v1/trips/bad/invitations/" + INV).with(token()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Invalid trip id."));
        verifyNoInteractions(service);
    }

    @Test
    void conflictsCarryTheirMachineCodeAndNeverTheEmail() throws Exception {
        for (var c : List.of(InvitationConflictException.alreadyMember(), InvitationConflictException.alreadyPending(),
                InvitationConflictException.tripFull())) {
            doThrow(c).when(service).create(any(), any(), any());
            problem(mockMvc.perform(post(BASE).with(token()).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"email\":\"" + EMAIL + "\"}")), 409)
                    .andExpect(jsonPath("$.code").value(c.getBody().getProperties().get("code")))
                    .andExpect(jsonPath("$.title").value("Conflict"));
        }
    }

    @Test
    void theHourlyLimitIs429WithRetryAfterAndThePendingLimitWithout() throws Exception {
        doThrow(InvitationLimitException.hourlyLimit(1234)).when(service).create(any(), any(), any());
        problem(mockMvc.perform(post(BASE).with(token()).contentType(MediaType.APPLICATION_JSON).content("{}")), 429)
                .andExpect(header().string("Retry-After", "1234"))
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"));

        doThrow(InvitationLimitException.pendingLimit()).when(service).create(any(), any(), any());
        problem(mockMvc.perform(post(BASE).with(token()).contentType(MediaType.APPLICATION_JSON).content("{}")), 429)
                .andExpect(header().doesNotExist("Retry-After"))
                .andExpect(jsonPath("$.code").value("pending_limit_reached"));
    }

    @Test
    void validationErrorsUseTheErrorsListAndNeverEchoTheInput() throws Exception {
        doThrow(InvitationValidationException.field("email", "must be a valid email address"))
                .when(service).create(any(), any(), any());
        problem(mockMvc.perform(post(BASE).with(token()).contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"" + EMAIL + "\"}")), 400)
                .andExpect(jsonPath("$.errors[0].field").value("email"))
                .andExpect(jsonPath("$.errors[0].message").value("must be a valid email address"));
    }

    @Test
    void anAbsentBodyIsHandedOverAsAnEmptyArraySoTheServiceDecidesAfterAuthorization() throws Exception {
        when(service.create(any(), eq(TRIP), eq(new byte[0]))).thenThrow(InvitationValidationException.malformedBody());
        problem(mockMvc.perform(post(BASE).with(token())), 400).andExpect(jsonPath("$.detail").value("Malformed request body."));
    }

    @Test
    void authorizationErrorsAreDecidedByTheServiceAndRenderedAsProblems() throws Exception {
        doThrow(new ErrorResponseException(HttpStatus.FORBIDDEN)).when(service).create(any(), any(), any());
        mockMvc.perform(post(BASE).with(token()).contentType(MediaType.APPLICATION_JSON).content("garbage"))
                .andExpect(status().isForbidden());
    }

    @Test
    void listReturnsTheItemsEnvelopeAndPassesTheStatusThrough() throws Exception {
        when(service.list(any(), eq(TRIP), eq("ALL"))).thenReturn(List.of(invitation(InvitationStatus.EXPIRED)));

        mockMvc.perform(get(BASE + "?status=ALL").with(token()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].status").value("EXPIRED"))
                .andExpect(jsonPath("$.items[0].inviteeEmail").value(EMAIL));
        mockMvc.perform(get(BASE).with(token())).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(0));
        verify(service).list(any(), eq(TRIP), eq(null));
    }

    @Test
    void revokeIs204WithNoBody() throws Exception {
        mockMvc.perform(delete(BASE + "/" + INV).with(token())).andExpect(status().isNoContent())
                .andExpect(content().string(""));
        verify(service).revoke(any(), eq(TRIP), eq(INV));
    }

    @Test
    void revokeConflictAndNotFoundShapes() throws Exception {
        doThrow(InvitationConflictException.notPending()).when(service).revoke(any(), any(), any());
        problem(mockMvc.perform(delete(BASE + "/" + INV).with(token())), 409)
                .andExpect(jsonPath("$.code").value("invitation_not_pending"));

        doThrow(new InvitationNotFoundException()).when(service).revoke(any(), any(), any());
        problem(mockMvc.perform(delete(BASE + "/" + INV).with(token())), 404)
                .andExpect(jsonPath("$.detail").value("Invitation not found."))
                .andExpect(content().string(not(containsString(INV.toString()))));
    }

    // ---- resend

    @Test
    void resendReturns200WithTheInvitationAndTheUnchangedExpiryAndNoSecrets() throws Exception {
        when(service.resend(any(), eq(TRIP), eq(INV))).thenReturn(invitation(InvitationStatus.PENDING));

        mockMvc.perform(post(BASE + "/" + INV + "/resend").with(token()))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.id").value(INV.toString()))
                .andExpect(jsonPath("$.tripId").value(TRIP.toString()))
                .andExpect(jsonPath("$.inviteeEmail").value(EMAIL))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.lastSentAt").value("2030-01-01T00:00:00Z"))
                .andExpect(jsonPath("$.expiresAt").value("2030-01-08T00:00:00Z"))
                .andExpect(jsonPath("$.token").doesNotExist());
    }

    @Test
    void resendNeedsAuthenticationAndValidIdsBeforeTheServiceIsCalled() throws Exception {
        mockMvc.perform(post(BASE + "/" + INV + "/resend")).andExpect(status().isUnauthorized());
        mockMvc.perform(post(BASE + "/nope/resend").with(token())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Invalid invitation id."))
                .andExpect(content().string(not(containsString("nope"))));
        mockMvc.perform(post("/api/v1/trips/bad/invitations/" + INV + "/resend").with(token()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Invalid trip id."));
        mockMvc.perform(post(BASE + "/3-3-3-3-3/resend").with(token())).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }

    @Test
    void resendRendersCooldownAndHourlyLimitWithRetryAfterAndNotPendingAs409() throws Exception {
        doThrow(InvitationLimitException.resendCooldown(41)).when(service).resend(any(), any(), any());
        problem(mockMvc.perform(post(BASE + "/" + INV + "/resend").with(token())), 429)
                .andExpect(jsonPath("$.code").value("resend_cooldown"))
                .andExpect(header().string("Retry-After", "41"));

        doThrow(InvitationLimitException.hourlyLimit(300)).when(service).resend(any(), any(), any());
        problem(mockMvc.perform(post(BASE + "/" + INV + "/resend").with(token())), 429)
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"))
                .andExpect(header().string("Retry-After", "300"));

        doThrow(InvitationConflictException.notPending()).when(service).resend(any(), any(), any());
        problem(mockMvc.perform(post(BASE + "/" + INV + "/resend").with(token())), 409)
                .andExpect(jsonPath("$.code").value("invitation_not_pending"));

        doThrow(new InvitationNotFoundException()).when(service).resend(any(), any(), any());
        problem(mockMvc.perform(post(BASE + "/" + INV + "/resend").with(token())), 404)
                .andExpect(jsonPath("$.detail").value("Invitation not found."));
    }
}
