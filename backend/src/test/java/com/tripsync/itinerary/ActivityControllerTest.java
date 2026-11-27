package com.tripsync.itinerary;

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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Routes, status codes and shapes of the activity endpoints; the rules are in the service and database tests. */
@WebMvcTest(ActivityController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
@ExtendWith(OutputCaptureExtension.class)
class ActivityControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID ID = UUID.fromString("55555555-5555-5555-5555-555555555555");
    private static final String URL = "/api/v1/trips/" + TRIP + "/activities";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private ActivityService service;

    private static RequestPostProcessor token() {
        return jwt().jwt(j -> j.subject(ME.toString()).claim("email", "me@example.com"));
    }

    private static ActivityRow row() {
        Activity activity = new Activity(TRIP, ME, "secret-title", "secret-notes", ActivityCategory.NATURE,
                LocalDate.of(2027, 5, 2), LocalTime.of(9, 5), LocalTime.of(0, 0), "secret-place", "secret-address",
                null, ActivityStatus.PLANNED, 3);
        return new ActivityRow(activity, "Ann");
    }

    @Test
    void theResponsesCarryDatesAndTimesAsTextAndTheAuthorWithoutEmail(CapturedOutput output) throws Exception {
        when(service.list(any(), eq(TRIP))).thenReturn(List.of(row()));

        mockMvc.perform(get(URL).with(token()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].date").value("2027-05-02"))
                .andExpect(jsonPath("$.items[0].startTime").value("09:05"))
                .andExpect(jsonPath("$.items[0].endTime").value("00:00"))
                .andExpect(jsonPath("$.items[0].category").value("NATURE"))
                .andExpect(jsonPath("$.items[0].createdBy.userId").value(ME.toString()))
                .andExpect(jsonPath("$.items[0].createdBy.displayName").value("Ann"))
                .andExpect(content().string(not(containsString("email"))))
                .andExpect(content().string(not(containsString("example.com"))));
        assertThat(output.getAll()).doesNotContain("secret-");
    }

    @Test
    void createIs201WithLocationAndPatchIs200AndDeleteIs204AndBodiesReachTheServiceAsSent(CapturedOutput output)
            throws Exception {
        ActivityRow created = row();
        when(service.create(any(), eq(TRIP), any())).thenReturn(created);
        when(service.update(any(), eq(TRIP), eq(ID), any())).thenReturn(created);
        String sent = "{\"title\":\"secret-title\"}";

        mockMvc.perform(post(URL).with(token()).contentType(MediaType.APPLICATION_JSON).content(sent))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", containsString(URL + "/")))
                .andExpect(jsonPath("$.title").value("secret-title"));
        mockMvc.perform(patch(URL + "/" + ID).with(token()).contentType(MediaType.APPLICATION_JSON).content(sent))
                .andExpect(status().isOk());
        mockMvc.perform(delete(URL + "/" + ID).with(token()))
                .andExpect(status().isNoContent()).andExpect(content().string(""));

        ArgumentCaptor<byte[]> body = ArgumentCaptor.forClass(byte[].class);
        verify(service).create(any(), eq(TRIP), body.capture());
        assertThat(new String(body.getValue())).isEqualTo(sent);
        verify(service).delete(any(), eq(TRIP), eq(ID));
        assertThat(output.getAll()).doesNotContain("secret-");
    }

    @Test
    void anOversizedBodyIsReadOnlyJustPastTheLimit() throws Exception {
        when(service.create(any(), any(), any())).thenThrow(ActivityValidationException.malformedBody());

        mockMvc.perform(post(URL).with(token()).contentType(MediaType.APPLICATION_JSON)
                .content("x".repeat(500_000))).andExpect(status().isBadRequest());

        ArgumentCaptor<byte[]> body = ArgumentCaptor.forClass(byte[].class);
        verify(service).create(any(), eq(TRIP), body.capture());
        assertThat(body.getValue()).hasSize(ActivityRequest.MAX_BODY_BYTES + 1);
    }

    /**
     * Spring Boot's FormContentFilter, on by default, would read a PUT, PATCH or DELETE form body whole into memory,
     * before authentication and past the limit above. It is turned off, so a form body reaches the bounded read.
     */
    @Test
    void aFormContentTypeDoesNotGetTheBodyReadBeforeTheBoundedRead() throws Exception {
        when(service.update(any(), eq(TRIP), eq(ID), any())).thenThrow(ActivityValidationException.malformedBody());
        doThrow(ActivityValidationException.malformedBody()).when(service).reorder(any(), eq(TRIP), any());
        String sent = "x".repeat(500_000);

        mockMvc.perform(patch(URL + "/" + ID).with(token())
                .contentType(MediaType.APPLICATION_FORM_URLENCODED).content(sent)).andExpect(status().isBadRequest());
        mockMvc.perform(put(URL + "/order").with(token())
                .contentType(MediaType.APPLICATION_FORM_URLENCODED).content(sent)).andExpect(status().isBadRequest());

        ArgumentCaptor<byte[]> updated = ArgumentCaptor.forClass(byte[].class);
        verify(service).update(any(), eq(TRIP), eq(ID), updated.capture());
        assertThat(updated.getValue()).hasSize(ActivityRequest.MAX_BODY_BYTES + 1);
        ArgumentCaptor<byte[]> reordered = ArgumentCaptor.forClass(byte[].class);
        verify(service).reorder(any(), eq(TRIP), reordered.capture());
        assertThat(reordered.getValue()).hasSize(ActivityRequest.MAX_BODY_BYTES + 1);
    }

    /** What Spring MVC would print at DEBUG is the toString of what it writes: none of it carries user text. */
    @Test
    void nothingTheControllerReturnsPrintsUserText() {
        ActivityRow row = row();
        ActivityResponse response = ActivityResponse.from(row);
        for (Object printed : new Object[] {row, response, response.createdBy(),
            ActivityListResponse.from(List.of(row))}) {
            assertThat(printed.toString()).doesNotContain("secret-", "Ann");
        }
    }

    @Test
    void errorsAreProblemJsonWithTheirCodes() throws Exception {
        doThrow(new ActivityNotFoundException()).when(service).delete(any(), any(), any());
        mockMvc.perform(delete(URL + "/" + ID).with(token()))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("activity_not_found"));
        when(service.update(any(), any(), any(), any())).thenThrow(ActivityConflictException.changed());
        mockMvc.perform(patch(URL + "/" + ID).with(token()).content("{}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("activity_changed"));
        when(service.create(any(), any(), any())).thenThrow(ActivityConflictException.limitReached());
        mockMvc.perform(post(URL).with(token()).content("{}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("activity_limit_reached"));
        when(service.list(any(), any())).thenThrow(new RuntimeException("secret-detail"));
        mockMvc.perform(get(URL).with(token()))
                .andExpect(status().isInternalServerError())
                .andExpect(content().string(not(containsString("secret"))));
    }

    @Test
    void badIdsAreGeneric400WithoutEchoAndNeverReachTheService() throws Exception {
        String bad = "secret-value-xyz";
        String badTrip = "/api/v1/trips/" + bad + "/activities";
        // The exact fixed text ("instance" is the request's own path and may repeat it).
        Map<MockHttpServletRequestBuilder, String> requests = Map.of(
                get(badTrip), "Invalid trip id.",
                post(badTrip).content("{}"), "Invalid trip id.",
                patch(URL + "/" + bad).content("{}"), "Invalid activity id.",
                delete(URL + "/" + bad), "Invalid activity id.",
                delete(badTrip + "/" + ID), "Invalid trip id.");
        for (var request : requests.entrySet()) {
            mockMvc.perform(request.getKey().with(token()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value(request.getValue()));
        }
        verifyNoInteractions(service);
    }

    @Test
    void everyRouteNeedsAuthentication() throws Exception {
        for (var request : List.of(get(URL), post(URL).content("{}"), patch(URL + "/" + ID).content("{}"),
                delete(URL + "/" + ID), put(URL + "/order").content("{}"))) {
            mockMvc.perform(request).andExpect(status().isUnauthorized());
        }
        verifyNoInteractions(service);
    }

    @Test
    void reorderingHandsTheRawBodyOnAndAnswers204WithNothing() throws Exception {
        String body = "{\"date\":null,\"activityIds\":[]}";
        mockMvc.perform(put(URL + "/order").with(token()).content(body))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));
        var sent = ArgumentCaptor.forClass(byte[].class);
        verify(service).reorder(any(), any(), sent.capture());
        assertThat(new String(sent.getValue(), StandardCharsets.UTF_8)).isEqualTo(body);
    }

    @Test
    void reorderingRefusesABadTripIdWithoutEchoingItAndNeverTreatsOrderAsAnActivity() throws Exception {
        mockMvc.perform(put("/api/v1/trips/nope/activities/order").with(token()).content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Invalid trip id."));
        mockMvc.perform(patch(URL + "/order").with(token()).content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Invalid activity id."));
        mockMvc.perform(delete(URL + "/order").with(token())).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }
}
