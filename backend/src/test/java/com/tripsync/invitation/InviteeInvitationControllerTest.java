package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Status codes and problem+json shapes of the invitee endpoints; the rules are in the service tests. */
@WebMvcTest(InviteeInvitationController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
class InviteeInvitationControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID INV = UUID.fromString("44444444-4444-4444-4444-444444444444");
    private static final String BASE = "/api/v1/invitations";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private InviteeInvitationService service;

    private static RequestPostProcessor token() {
        return jwt().jwt(j -> j.subject(ME.toString()).claim("email", "me@example.com"));
    }

    private static InviteeInvitation view(InvitationStatus status) {
        Instant t = Instant.parse("2030-01-01T00:00:00Z");
        return new InviteeInvitation(INV, status, t, t.plusSeconds(7 * 86400), "Roma", "Rome", "IT",
                LocalDate.of(2030, 4, 10), LocalDate.of(2030, 4, 17), "Alice");
    }

    private ResultActions problem(ResultActions result, int status) throws Exception {
        return result.andExpect(status().is(status))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(status))
                .andExpect(content().string(not(containsString(INV.toString()))))
                .andExpect(content().string(not(containsString(TRIP.toString()))))
                .andExpect(content().string(not(containsString("Exception"))));
    }

    @Test
    void unauthenticatedRequestsAre401WithoutTouchingTheService() throws Exception {
        for (var request : List.of(get(BASE), get(BASE + "/" + INV), post(BASE + "/" + INV + "/accept"),
                post(BASE + "/" + INV + "/decline"))) {
            mockMvc.perform(request).andExpect(status().isUnauthorized())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        }
        verifyNoInteractions(service);
    }

    @Test
    void listReturnsOnlyTheWhitelistedFields() throws Exception {
        when(service.list(any())).thenReturn(List.of(view(InvitationStatus.PENDING)));

        mockMvc.perform(get(BASE).with(token())).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(INV.toString()))
                .andExpect(jsonPath("$.items[0].status").value("PENDING"))
                .andExpect(jsonPath("$.items[0].createdAt").value("2030-01-01T00:00:00Z"))
                .andExpect(jsonPath("$.items[0].expiresAt").value("2030-01-08T00:00:00Z"))
                .andExpect(jsonPath("$.items[0].trip.name").value("Roma"))
                .andExpect(jsonPath("$.items[0].trip.destinationCity").value("Rome"))
                .andExpect(jsonPath("$.items[0].trip.destinationCountry").value("IT"))
                .andExpect(jsonPath("$.items[0].trip.startDate").value("2030-04-10"))
                .andExpect(jsonPath("$.items[0].trip.endDate").value("2030-04-17"))
                .andExpect(jsonPath("$.items[0].invitedBy.displayName").value("Alice"))
                .andExpect(jsonPath("$.items[0].tripId").doesNotExist())
                .andExpect(jsonPath("$.items[0].inviteeEmail").doesNotExist())
                .andExpect(jsonPath("$.items[0].trip.id").doesNotExist())
                .andExpect(jsonPath("$.items[0].trip.description").doesNotExist())
                .andExpect(jsonPath("$.items[0].invitedBy.id").doesNotExist())
                .andExpect(jsonPath("$.items[0].invitedBy.email").doesNotExist());
    }

    @Test
    void getReturnsTheInvitationWithItsEffectiveStatus() throws Exception {
        when(service.get(any(), eq(INV))).thenReturn(view(InvitationStatus.EXPIRED));

        mockMvc.perform(get(BASE + "/" + INV).with(token())).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("EXPIRED"))
                .andExpect(jsonPath("$.trip.name").value("Roma"));
    }

    @Test
    void aRevokedPreviewOmitsTheTripAndInviterKeysAndKeepsTheStatusMetadata() throws Exception {
        when(service.get(any(), eq(INV))).thenReturn(view(InvitationStatus.REVOKED));

        String body = mockMvc.perform(get(BASE + "/" + INV).with(token())).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(INV.toString()))
                .andExpect(jsonPath("$.status").value("REVOKED"))
                .andExpect(jsonPath("$.createdAt").value("2030-01-01T00:00:00Z"))
                .andExpect(jsonPath("$.expiresAt").value("2030-01-08T00:00:00Z"))
                .andReturn().getResponse().getContentAsString();

        assertThat(body).doesNotContain("\"trip\"").doesNotContain("\"invitedBy\"").doesNotContain("Roma")
                .doesNotContain("Alice").doesNotContain("null");
    }

    @Test
    void everyOtherStatusKeepsItsPreview() throws Exception {
        for (InvitationStatus status : List.of(InvitationStatus.DECLINED, InvitationStatus.EXPIRED,
                InvitationStatus.ACCEPTED, InvitationStatus.PENDING)) {
            when(service.get(any(), eq(INV))).thenReturn(view(status));
            mockMvc.perform(get(BASE + "/" + INV).with(token())).andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value(status.name()))
                    .andExpect(jsonPath("$.trip.name").value("Roma"))
                    .andExpect(jsonPath("$.invitedBy.displayName").value("Alice"));
        }
    }

    @Test
    void acceptReturns200WithTripIdAndRoleAndIgnoresAnyBody() throws Exception {
        when(service.accept(any(), eq(INV))).thenReturn(new AcceptInvitationResponse(TRIP, "MEMBER"));

        mockMvc.perform(post(BASE + "/" + INV + "/accept").with(token()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"tripId\":\"" + UUID.randomUUID() + "\",\"role\":\"OWNER\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tripId").value(TRIP.toString()))
                .andExpect(jsonPath("$.role").value("MEMBER"));
        mockMvc.perform(post(BASE + "/" + INV + "/accept").with(token()).contentType(MediaType.TEXT_PLAIN).content("garbage"))
                .andExpect(status().isOk());
    }

    @Test
    void declineReturns204WithAnEmptyBody() throws Exception {
        mockMvc.perform(post(BASE + "/" + INV + "/decline").with(token())).andExpect(status().isNoContent())
                .andExpect(content().string(""));
        verify(service).decline(any(), eq(INV));
    }

    @Test
    void aBadInvitationIdIsAGeneric400BeforeTheServiceIsCalled() throws Exception {
        for (String id : new String[] {"nope", "3-3-3-3-3", "44444444-4444-4444-4444-44444444444", "44444444444444444444444444444444"}) {
            for (var request : List.of(get(BASE + "/" + id), post(BASE + "/" + id + "/accept"), post(BASE + "/" + id + "/decline"))) {
                mockMvc.perform(request.with(token())).andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.detail").value("Invalid invitation id."))
                        .andExpect(content().string(not(containsString(id))));
            }
        }
        verifyNoInteractions(service);
    }

    @Test
    void goneAndConflictProblemsCarryTheirMachineCode() throws Exception {
        for (var gone : List.of(InvitationGoneException.expired(), InvitationGoneException.revoked(),
                InvitationGoneException.declined(), InvitationGoneException.alreadyUsed())) {
            doThrow(gone).when(service).accept(any(), any());
            problem(mockMvc.perform(post(BASE + "/" + INV + "/accept").with(token())), 410)
                    .andExpect(jsonPath("$.title").value("Gone"))
                    .andExpect(jsonPath("$.code").value(gone.getBody().getProperties().get("code")));
        }
        for (var conflict : List.of(InvitationConflictException.tripFull(), InvitationConflictException.stateChanged())) {
            doThrow(conflict).when(service).accept(any(), any());
            problem(mockMvc.perform(post(BASE + "/" + INV + "/accept").with(token())), 409)
                    .andExpect(jsonPath("$.code").value(conflict.getBody().getProperties().get("code")));
        }
        doThrow(InvitationGoneException.revoked()).when(service).decline(any(), any());
        problem(mockMvc.perform(post(BASE + "/" + INV + "/decline").with(token())), 410)
                .andExpect(jsonPath("$.code").value("invitation_revoked"));
    }

    @Test
    void unknownAndForeignInvitationsHaveByteIdenticalNotFoundBodies() throws Exception {
        doThrow(new InvitationNotFoundException()).when(service).get(any(), any());
        String first = problem(mockMvc.perform(get(BASE + "/" + INV).with(token())), 404)
                .andExpect(jsonPath("$.detail").value("Invitation not found.")).andReturn().getResponse().getContentAsString();
        doThrow(new InvitationNotFoundException()).when(service).get(any(), any());
        String second = mockMvc.perform(get(BASE + "/" + UUID.randomUUID()).with(token())).andReturn().getResponse().getContentAsString();

        assertThat(first).isEqualTo(second);
        for (var path : List.of("/accept", "/decline")) {
            doThrow(new InvitationNotFoundException()).when(service).accept(any(), any());
            doThrow(new InvitationNotFoundException()).when(service).decline(any(), any());
            String body = problem(mockMvc.perform(post(BASE + "/" + INV + path).with(token())), 404)
                    .andReturn().getResponse().getContentAsString();
            assertThat(body).isEqualTo(first);
        }
    }

    @Test
    void verificationFailuresRenderTheirDocumentedStatusesWithGenericProblemBodies() throws Exception {
        int[] expected = {401, 403, 503, 502};
        EmailVerificationException.Reason[] reasons = {EmailVerificationException.Reason.UNAUTHENTICATED,
            EmailVerificationException.Reason.NOT_VERIFIED, EmailVerificationException.Reason.UNAVAILABLE,
            EmailVerificationException.Reason.BAD_RESPONSE};
        for (int i = 0; i < reasons.length; i++) {
            doThrow(new EmailVerificationException(reasons[i])).when(service).list(any());
            doThrow(new EmailVerificationException(reasons[i])).when(service).accept(any(), any());
            problem(mockMvc.perform(get(BASE).with(token())), expected[i]);
            problem(mockMvc.perform(post(BASE + "/" + INV + "/accept").with(token())), expected[i]);
        }
    }

    @Test
    void theLocalVerificationThrottleIs429WithCodeAndRetryAfterOnEveryInviteeEndpointAndDiffersFromTheOtherFailures()
            throws Exception {
        var throttled = new com.tripsync.auth.VerificationThrottledException(7);
        doThrow(throttled).when(service).list(any());
        doThrow(throttled).when(service).get(any(), any());
        doThrow(throttled).when(service).accept(any(), any());
        doThrow(throttled).when(service).decline(any(), any());

        for (ResultActions result : List.of(
                mockMvc.perform(get(BASE).with(token())),
                mockMvc.perform(get(BASE + "/" + INV).with(token())),
                mockMvc.perform(post(BASE + "/" + INV + "/accept").with(token())),
                mockMvc.perform(post(BASE + "/" + INV + "/decline").with(token())))) {
            problem(result, 429).andExpect(jsonPath("$.code").value("verification_throttled"))
                    .andExpect(jsonPath("$.title").value("Too Many Requests"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                            .string("Retry-After", "7"))
                    .andExpect(content().string(not(containsString("me@example.com"))))
                    .andExpect(content().string(not(containsString(ME.toString()))));
        }
    }

    @Test
    void aMalformedIdIs400BeforeTheVerificationThrottleCouldBeConsumed() throws Exception {
        mockMvc.perform(get(BASE + "/nope").with(token())).andExpect(status().isBadRequest());
        mockMvc.perform(post(BASE + "/nope/accept").with(token())).andExpect(status().isBadRequest());
        mockMvc.perform(post(BASE + "/nope/decline").with(token())).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }
}
