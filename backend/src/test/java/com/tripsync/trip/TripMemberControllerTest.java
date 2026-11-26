package com.tripsync.trip;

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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Status codes and problem+json shapes of the member routes; the rules themselves are in the service tests. */
@WebMvcTest(TripMemberController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
class TripMemberControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID OTHER = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final UUID TRIP_ID = UUID.fromString("33333333-3333-3333-3333-333333333333");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private TripMemberService service;

    private static RequestPostProcessor token(UUID sub) {
        return jwt().jwt(j -> j.subject(sub.toString()).claim("email", "me@example.com"));
    }

    private ResultActions problem(ResultActions result, int status) throws Exception {
        return result.andExpect(status().is(status))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(status))
                .andExpect(content().string(not(containsString(TRIP_ID.toString()))))
                .andExpect(content().string(not(containsString(OTHER.toString()))))
                .andExpect(content().string(not(containsString("Exception"))));
    }

    // ---- unauthenticated

    @Test
    void unauthenticatedRequestsAre401ProblemWithoutTouchingTheService() throws Exception {
        for (var request : List.of(
                get("/api/v1/trips/" + TRIP_ID + "/members"),
                delete("/api/v1/trips/" + TRIP_ID + "/members/" + OTHER),
                post("/api/v1/trips/" + TRIP_ID + "/leave"))) {
            mockMvc.perform(request)
                    .andExpect(status().isUnauthorized())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        }
        verifyNoInteractions(service);
    }

    // ---- GET members

    @Test
    void listReturnsTheItemsEnvelopeWithoutEmails() throws Exception {
        when(service.list(any(), eq(TRIP_ID))).thenReturn(List.of(
                new MemberView(ME, "Owner", TripRole.OWNER, Instant.parse("2026-01-02T03:04:05Z")),
                new MemberView(OTHER, "Guest", TripRole.MEMBER, Instant.parse("2026-02-02T03:04:05Z"))));

        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID + "/members").with(token(ME)))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].length()").value(4))
                .andExpect(jsonPath("$.items[0].userId").value(ME.toString()))
                .andExpect(jsonPath("$.items[0].displayName").value("Owner"))
                .andExpect(jsonPath("$.items[0].role").value("OWNER"))
                .andExpect(jsonPath("$.items[0].joinedAt").value("2026-01-02T03:04:05Z"))
                .andExpect(jsonPath("$.items[1].role").value("MEMBER"))
                .andExpect(content().string(not(containsString("email"))));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(service).list(jwt.capture(), eq(TRIP_ID));
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
    }

    @Test
    void listOfAnInaccessibleTripIsTheGeneric404() throws Exception {
        when(service.list(any(), any())).thenThrow(new TripNotFoundException());

        problem(mockMvc.perform(get("/api/v1/trips/" + TRIP_ID + "/members").with(token(OTHER))), 404)
                .andExpect(jsonPath("$.detail").value("Trip not found."));
    }

    // ---- DELETE member

    @Test
    void removeIs204WithNoBodyAndPassesTheTokenAndBothIds() throws Exception {
        mockMvc.perform(delete("/api/v1/trips/" + TRIP_ID + "/members/" + OTHER).with(token(ME)))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(service).remove(jwt.capture(), eq(TRIP_ID), eq(OTHER));
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
    }

    @Test
    void removeMapsForbiddenNotFoundMemberNotFoundAndConflict() throws Exception {
        String url = "/api/v1/trips/" + TRIP_ID + "/members/" + OTHER;

        doThrow(new TripForbiddenException()).when(service).remove(any(), any(), any());
        problem(mockMvc.perform(delete(url).with(token(ME))), 403)
                .andExpect(jsonPath("$.title").value("Forbidden"))
                .andExpect(jsonPath("$.detail").value("You do not have permission to do this."));

        doThrow(new TripNotFoundException()).when(service).remove(any(), any(), any());
        problem(mockMvc.perform(delete(url).with(token(ME))), 404)
                .andExpect(jsonPath("$.detail").value("Trip not found."));

        doThrow(new MemberNotFoundException()).when(service).remove(any(), any(), any());
        problem(mockMvc.perform(delete(url).with(token(ME))), 404)
                .andExpect(jsonPath("$.detail").value("Member not found."));

        doThrow(TripConflictException.ownerCannotBeRemoved()).when(service).remove(any(), any(), any());
        problem(mockMvc.perform(delete(url).with(token(ME))), 409)
                .andExpect(jsonPath("$.title").value("Conflict"))
                .andExpect(jsonPath("$.detail").value("The trip owner cannot be removed."));
    }

    // ---- POST leave

    @Test
    void leaveIs204WithNoBody() throws Exception {
        mockMvc.perform(post("/api/v1/trips/" + TRIP_ID + "/leave").with(token(OTHER)))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(service).leave(jwt.capture(), eq(TRIP_ID));
        assertThat(jwt.getValue().getSubject()).isEqualTo(OTHER.toString());
    }

    @Test
    void leaveMapsNotFoundAndConflict() throws Exception {
        doThrow(TripConflictException.ownerCannotLeave()).when(service).leave(any(), any());
        problem(mockMvc.perform(post("/api/v1/trips/" + TRIP_ID + "/leave").with(token(ME))), 409)
                .andExpect(jsonPath("$.detail").value("The trip owner cannot leave the trip."));

        doThrow(new TripNotFoundException()).when(service).leave(any(), any());
        problem(mockMvc.perform(post("/api/v1/trips/" + TRIP_ID + "/leave").with(token(ME))), 404)
                .andExpect(jsonPath("$.detail").value("Trip not found."));
    }

    // ---- POST ownership

    private ResultActions transfer(String tripId, String body) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + tripId + "/ownership").with(token(ME))
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private static String target(Object userId) {
        return "{\"userId\":\"" + userId + "\"}";
    }

    @Test
    void transferIs204WithNoBodyAndTakesOnlyTheTargetFromTheBody() throws Exception {
        transfer(TRIP_ID.toString(), "{\"userId\":\"" + OTHER + "\",\"role\":\"OWNER\",\"callerId\":\"" + OTHER + "\"}")
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(service).transferOwnership(jwt.capture(), eq(TRIP_ID), eq(OTHER));
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
    }

    @Test
    void transferMapsForbiddenNotFoundMemberNotFoundAndConflict() throws Exception {
        doThrow(new TripForbiddenException()).when(service).transferOwnership(any(), any(), any());
        problem(transfer(TRIP_ID.toString(), target(OTHER)), 403);

        doThrow(new TripNotFoundException()).when(service).transferOwnership(any(), any(), any());
        problem(transfer(TRIP_ID.toString(), target(OTHER)), 404)
                .andExpect(jsonPath("$.detail").value("Trip not found."))
                .andExpect(jsonPath("$.code").doesNotExist());

        doThrow(new MemberNotFoundException()).when(service).transferOwnership(any(), any(), any());
        problem(transfer(TRIP_ID.toString(), target(OTHER)), 404)
                .andExpect(jsonPath("$.code").value("member_not_found"));

        doThrow(TripConflictException.targetAlreadyOwner()).when(service).transferOwnership(any(), any(), any());
        problem(transfer(TRIP_ID.toString(), target(OTHER)), 409)
                .andExpect(jsonPath("$.code").value("target_already_owner"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{", "[]", "{}", "{\"userId\":null}", "{\"userId\":7}", "{\"userId\":true}",
        "{\"userId\":\"secret-value-xyz\"}", "{\"userId\":\"3-3-3-3-3\"}", "{\"username\":\"secret-value-xyz\"}",
        "{\"email\":\"secret-value-xyz@example.com\"}"})
    void transferWithoutAUsableUserIdIsA400ThatEchoesNothingAndNeverReachesTheService(String body) throws Exception {
        problem(transfer(TRIP_ID.toString(), body), 400)
                .andExpect(content().string(not(containsString("secret-value-xyz"))));
        verifyNoInteractions(service);
    }

    @Test
    void transferRequiresAuthenticationAndPost() throws Exception {
        mockMvc.perform(post("/api/v1/trips/" + TRIP_ID + "/ownership")
                        .contentType(MediaType.APPLICATION_JSON).content(target(OTHER)))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID + "/ownership").with(token(ME)))
                .andExpect(status().isMethodNotAllowed());
        problem(transfer("not-a-uuid", target(OTHER)), 400)
                .andExpect(jsonPath("$.detail").value("Invalid trip id."));
        verifyNoInteractions(service);
    }

    // ---- ids

    @ParameterizedTest
    @ValueSource(strings = {"not-a-uuid", "1234", "33333333-3333-3333-3333-33333333333", "3-3-3-3-3",
        "33333333-3333-3333-3333-33333333333g", "secret-value-xyz"})
    void malformedIdsAreGeneric400WithoutEchoingThemAndNeverReachTheService(String bad) throws Exception {
        problem(mockMvc.perform(get("/api/v1/trips/" + bad + "/members").with(token(ME))), 400)
                .andExpect(jsonPath("$.detail").value("Invalid trip id."))
                .andExpect(content().string(not(containsString(bad))));
        problem(mockMvc.perform(post("/api/v1/trips/" + bad + "/leave").with(token(ME))), 400)
                .andExpect(jsonPath("$.detail").value("Invalid trip id."))
                .andExpect(content().string(not(containsString(bad))));
        problem(mockMvc.perform(delete("/api/v1/trips/" + bad + "/members/" + OTHER).with(token(ME))), 400)
                .andExpect(jsonPath("$.detail").value("Invalid trip id."));
        problem(mockMvc.perform(delete("/api/v1/trips/" + TRIP_ID + "/members/" + bad).with(token(ME))), 400)
                .andExpect(jsonPath("$.detail").value("Invalid user id."))
                .andExpect(content().string(not(containsString(bad))));
        verifyNoInteractions(service);
    }

    @Test
    void unsupportedMethodsAre405Problem() throws Exception {
        mockMvc.perform(put("/api/v1/trips/" + TRIP_ID + "/members").with(token(ME)))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID + "/leave").with(token(ME)))
                .andExpect(status().isMethodNotAllowed());
        mockMvc.perform(post("/api/v1/trips/" + TRIP_ID + "/members/" + OTHER).with(token(ME)))
                .andExpect(status().isMethodNotAllowed());
        verifyNoInteractions(service);
    }

    @Test
    void unexpectedServiceFailureIs500ProblemWithoutLeaks() throws Exception {
        when(service.list(any(), any())).thenThrow(new RuntimeException("boom-secret"));

        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID + "/members").with(token(ME)))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(content().string(not(containsString("boom-secret"))));
    }
}
