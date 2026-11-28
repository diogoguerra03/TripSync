package com.tripsync.trip;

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
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.json.JsonMapper;

@WebMvcTest(TripController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
@ExtendWith(OutputCaptureExtension.class)
class TripControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID OTHER = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final UUID TRIP_ID = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final Instant CREATED = Instant.parse("2026-01-02T03:04:05Z");
    private static final JsonMapper JSON = new JsonMapper();

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private TripService tripService;

    private static RequestPostProcessor token(UUID sub) {
        return jwt().jwt(j -> j.subject(sub.toString()).claim("email", "me@example.com"));
    }

    private static TripView trip(UUID id, UUID owner, String name, String description) {
        return trip(id, owner, name, description, TripRole.OWNER, 1);
    }

    private static TripView trip(UUID id, UUID owner, String name, String description, TripRole role, long members) {
        Trip trip = new Trip(owner, name, "Rome", "IT", LocalDate.of(2027, 4, 10), LocalDate.of(2027, 4, 17), description);
        ReflectionTestUtils.setField(trip, "id", id);
        ReflectionTestUtils.setField(trip, "createdAt", CREATED);
        ReflectionTestUtils.setField(trip, "updatedAt", CREATED);
        return new TripView(trip, role, members);
    }

    /** A valid body; overrides replace (null value removes nothing: use {@link #without}). */
    private static Map<String, Object> valid() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("name", "Roma 2027");
        body.put("destinationCity", "Rome");
        body.put("destinationCountry", "IT");
        body.put("startDate", "2027-04-10");
        body.put("endDate", "2027-04-17");
        return body;
    }

    private static Map<String, Object> with(String key, Object value) {
        Map<String, Object> body = valid();
        body.put(key, value);
        return body;
    }

    private static Map<String, Object> without(String key) {
        Map<String, Object> body = valid();
        body.remove(key);
        return body;
    }

    private static String json(Map<String, Object> body) {
        return JSON.writeValueAsString(body);
    }

    private org.springframework.test.web.servlet.ResultActions postTrip(String body) throws Exception {
        return mockMvc.perform(post("/api/v1/trips").with(token(ME)).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    // ---- unauthenticated

    @Test
    void unauthenticatedRequestsAre401ProblemWithoutTouchingTheService() throws Exception {
        mockMvc.perform(post("/api/v1/trips").contentType(MediaType.APPLICATION_JSON).content(json(valid())))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        mockMvc.perform(get("/api/v1/trips"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(tripService);
    }

    // ---- POST

    @Test
    void postCreatesAndReturns201WithLocationAndTheDocumentedShape() throws Exception {
        when(tripService.create(any(), any())).thenReturn(trip(TRIP_ID, ME, "Roma 2027", "Notes"));

        postTrip(json(with("description", "Notes")))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "/api/v1/trips/" + TRIP_ID))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.id").value(TRIP_ID.toString()))
                .andExpect(jsonPath("$.name").value("Roma 2027"))
                .andExpect(jsonPath("$.destinationCity").value("Rome"))
                .andExpect(jsonPath("$.destinationCountry").value("IT"))
                .andExpect(jsonPath("$.startDate").value("2027-04-10"))
                .andExpect(jsonPath("$.endDate").value("2027-04-17"))
                .andExpect(jsonPath("$.description").value("Notes"))
                .andExpect(jsonPath("$.ownerId").value(ME.toString()))
                .andExpect(jsonPath("$.createdAt").value("2026-01-02T03:04:05Z"))
                .andExpect(jsonPath("$.updatedAt").value("2026-01-02T03:04:05Z"))
                .andExpect(jsonPath("$.role").value("OWNER"))
                .andExpect(jsonPath("$.memberCount").value(1))
                .andExpect(jsonPath("$.length()").value(13))
                .andExpect(jsonPath("$.participantsCount").doesNotExist())
                .andExpect(jsonPath("$.status").doesNotExist());
    }

    @Test
    void postPassesTheNormalisedRequestAndTheTokenToTheService() throws Exception {
        when(tripService.create(any(), any())).thenReturn(trip(TRIP_ID, ME, "Roma", null));
        Map<String, Object> body = valid();
        body.put("name", "  Roma  ");
        body.put("destinationCountry", " it ");
        body.put("description", "   ");

        postTrip(json(body)).andExpect(status().isCreated());

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        ArgumentCaptor<CreateTripRequest> request = ArgumentCaptor.forClass(CreateTripRequest.class);
        verify(tripService).create(jwt.capture(), request.capture());
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
        assertThat(request.getValue()).isEqualTo(new CreateTripRequest(
                "Roma", "Rome", "IT", LocalDate.of(2027, 4, 10), LocalDate.of(2027, 4, 17), null));
    }

    @Test
    void postIgnoresOwnerAndOtherUnknownPropertiesInTheBody() throws Exception {
        when(tripService.create(any(), any())).thenReturn(trip(TRIP_ID, ME, "Roma 2027", null));
        Map<String, Object> body = valid();
        body.put("ownerId", OTHER.toString());
        body.put("id", OTHER.toString());
        body.put("status", "ARCHIVED");
        body.put("createdAt", "1999-01-01T00:00:00Z");

        postTrip(json(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.ownerId").value(ME.toString()))
                .andExpect(jsonPath("$.id").value(TRIP_ID.toString()));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(tripService).create(jwt.capture(), any());
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString()); // the only identity the service gets
    }

    @Test
    void postAcceptsBoundaryValues() throws Exception {
        when(tripService.create(any(), any())).thenReturn(trip(TRIP_ID, ME, "Roma 2027", null));
        Map<String, Object> body = valid();
        body.put("name", "n".repeat(100));
        body.put("destinationCity", "😀".repeat(100));
        body.put("description", "d".repeat(2000));
        body.put("startDate", "2027-01-01");
        body.put("endDate", "2028-01-01"); // 365 days

        postTrip(json(body)).andExpect(status().isCreated());
    }

    @Test
    void postAcceptsLeapDayAndYearBounds() throws Exception {
        when(tripService.create(any(), any())).thenReturn(trip(TRIP_ID, ME, "Roma 2027", null));
        Map<String, Object> body = valid();
        body.put("startDate", "2000-02-29");
        body.put("endDate", "2000-03-01");
        postTrip(json(body)).andExpect(status().isCreated());
        body.put("startDate", "2100-12-30");
        body.put("endDate", "2100-12-31");
        postTrip(json(body)).andExpect(status().isCreated());
    }

    // ---- validation: each failure names its field

    static Stream<Arguments> invalidBodies() {
        return Stream.of(
                Arguments.of("name missing", without("name"), "name"),
                Arguments.of("name null", with("name", null), "name"),
                Arguments.of("name blank", with("name", "    "), "name"),
                Arguments.of("name 101", with("name", "n".repeat(101)), "name"),
                Arguments.of("name 101 emoji", with("name", "😀".repeat(101)), "name"),
                Arguments.of("name zero-width", with("name", "a​b"), "name"),
                Arguments.of("name control", with("name", "a\u0000b"), "name"),
                Arguments.of("name tab", with("name", "a\tb"), "name"),
                Arguments.of("city missing", without("destinationCity"), "destinationCity"),
                Arguments.of("city blank", with("destinationCity", ""), "destinationCity"),
                Arguments.of("city 101", with("destinationCity", "c".repeat(101)), "destinationCity"),
                Arguments.of("city bidi", with("destinationCity", "a‮b"), "destinationCity"),
                Arguments.of("country missing", without("destinationCountry"), "destinationCountry"),
                Arguments.of("country unknown", with("destinationCountry", "xx"), "destinationCountry"),
                Arguments.of("country name", with("destinationCountry", "Portugal"), "destinationCountry"),
                Arguments.of("country digit", with("destinationCountry", "pt1"), "destinationCountry"),
                Arguments.of("country blank", with("destinationCountry", " "), "destinationCountry"),
                Arguments.of("description 2001", with("description", "d".repeat(2001)), "description"),
                Arguments.of("description control", with("description", "a\u0000b"), "description"),
                Arguments.of("description zero-width", with("description", "a​b"), "description"),
                Arguments.of("startDate missing", without("startDate"), "startDate"),
                Arguments.of("startDate null", with("startDate", null), "startDate"),
                Arguments.of("startDate year 1999", with("startDate", "1999-12-31"), "startDate"),
                Arguments.of("startDate year 12027", with("startDate", "+12027-04-10"), "startDate"),
                Arguments.of("startDate negative year", with("startDate", "-2027-04-10"), "startDate"),
                Arguments.of("endDate missing", without("endDate"), "endDate"),
                Arguments.of("endDate year 2101", with("endDate", "2101-01-01"), "endDate"),
                Arguments.of("end before start", with("endDate", "2027-04-09"), "endDate"),
                Arguments.of("span 366 days", with("startDate", "2027-01-01", "endDate", "2028-01-02"), "endDate"));
    }

    private static Map<String, Object> with(String key1, Object value1, String key2, Object value2) {
        Map<String, Object> body = with(key1, value1);
        body.put(key2, value2);
        return body;
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidBodies")
    void invalidBodyIs400ProblemNamingTheField(String label, Map<String, Object> body, String field) throws Exception {
        postTrip(json(body))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.errors[?(@.field=='" + field + "')]").isNotEmpty())
                .andExpect(jsonPath("$.errors[?(@.field=='" + field + "')].message").isNotEmpty())
                .andExpect(content().string(not(containsString("Exception"))));
        verify(tripService, never()).create(any(), any());
    }

    @Test
    void crossFieldErrorsAreFieldErrorsOnEndDateNotGlobalOnes() throws Exception {
        postTrip(json(with("endDate", "2027-04-09")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors.length()").value(1))
                .andExpect(jsonPath("$.errors[0].field").value("endDate"))
                .andExpect(jsonPath("$.errors[0].message").value("must not be before startDate"));

        Map<String, Object> longTrip = valid();
        longTrip.put("startDate", "2027-01-01");
        longTrip.put("endDate", "2028-01-02");
        postTrip(json(longTrip))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors.length()").value(1))
                .andExpect(jsonPath("$.errors[0].field").value("endDate"))
                .andExpect(jsonPath("$.errors[0].message").value("must be at most 365 days after startDate"));
    }

    @Test
    void severalInvalidFieldsAreAllReported() throws Exception {
        Map<String, Object> body = valid();
        body.put("name", "");
        body.put("destinationCountry", "xx");
        body.put("startDate", "1999-01-01");
        postTrip(json(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[?(@.field=='name')]").isNotEmpty())
                .andExpect(jsonPath("$.errors[?(@.field=='destinationCountry')]").isNotEmpty())
                .andExpect(jsonPath("$.errors[?(@.field=='startDate')]").isNotEmpty());
    }

    @Test
    void validationMessagesNeverEchoTheValue() throws Exception {
        postTrip(json(with("name", "SECRET\u0000TOKEN")))
                .andExpect(status().isBadRequest())
                .andExpect(content().string(not(containsString("SECRET"))));
    }

    // ---- strict JSON types

    @ParameterizedTest
    @ValueSource(strings = {
        "\"2027-04-10T10:00:00Z\"", "\"2027-04-10T10:00:00+02:00\"", "\"2027-04-10T10:00:00\"",
        "20270410", "1.5", "true", "[2027,4,10]", "{\"year\":2027}", "\"2027-3-1\"", "\"2027-04-1\"",
        "\"2027-02-30\"", "\"2027-13-01\"", "\"2027/04/10\"", "\"10-04-2027\"", "\"\"", "\" 2027-04-10\"",
        "\"2027-04-10 \"", "\"27-04-10\"", "\"2027-04-10Z\"", "\"not a date\""})
    void nonStrictStartDateIs400OnThatField(String value) throws Exception {
        postTrip("{\"name\":\"A\",\"destinationCity\":\"B\",\"destinationCountry\":\"IT\","
                + "\"startDate\":" + value + ",\"endDate\":\"2027-04-17\"}")
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.errors.length()").value(1))
                .andExpect(jsonPath("$.errors[0].field").value("startDate"))
                .andExpect(jsonPath("$.errors[0].message").value("must be a valid date (yyyy-MM-dd)"))
                .andExpect(content().string(not(containsString("2027-02-30"))))
                .andExpect(content().string(not(containsString("not a date"))));
        verify(tripService, never()).create(any(), any());
    }

    @Test
    void invalidEndDateFormatIsReportedOnEndDate() throws Exception {
        postTrip(json(with("endDate", "2027-02-30")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("endDate"))
                .andExpect(jsonPath("$.errors[0].message").value("must be a valid date (yyyy-MM-dd)"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"123", "true", "1.5", "[\"a\"]", "{\"a\":1}"})
    void nonStringTextFieldsAre400OnThatField(String value) throws Exception {
        for (String field : List.of("name", "destinationCity", "destinationCountry", "description")) {
            Map<String, Object> body = valid();
            body.put(field, JSON.readValue(value, Object.class));
            postTrip(json(body))
                    .andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.errors[0].field").value(field))
                    .andExpect(jsonPath("$.errors[0].message").value("must be a string"));
        }
        verify(tripService, never()).create(any(), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"{not json", "", "[]", "\"x\"", "null", "{\"name\":"})
    void malformedOrNonObjectBodyIsGeneric400(String body) throws Exception {
        postTrip(body)
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.errors").doesNotExist())
                .andExpect(content().string(not(containsString("Exception"))));
        verify(tripService, never()).create(any(), any());
    }

    // ---- GET one

    @Test
    void getReturnsTheTripOfTheCaller() throws Exception {
        when(tripService.get(any(), eq(TRIP_ID))).thenReturn(trip(TRIP_ID, ME, "Roma 2027", null));

        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID).with(token(ME)))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.id").value(TRIP_ID.toString()))
                .andExpect(jsonPath("$.ownerId").value(ME.toString()));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(tripService).get(jwt.capture(), eq(TRIP_ID));
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
    }

    @Test
    void getReturnsNullDescriptionAsJsonNull() throws Exception {
        when(tripService.get(any(), eq(TRIP_ID))).thenReturn(trip(TRIP_ID, ME, "Roma 2027", null));

        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID).with(token(ME)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.description").value((Object) null));
    }

    @Test
    void getReportsTheCallersRoleAndTheMemberCountForAJoinedTrip() throws Exception {
        when(tripService.get(any(), eq(TRIP_ID))).thenReturn(trip(TRIP_ID, OTHER, "Roma 2027", null, TripRole.MEMBER, 3));

        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID).with(token(ME)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ownerId").value(OTHER.toString()))
                .andExpect(jsonPath("$.role").value("MEMBER"))
                .andExpect(jsonPath("$.memberCount").value(3));
    }

    @Test
    void forbiddenIsAGenericProblemWithNoLeaks(CapturedOutput output) throws Exception {
        when(tripService.update(any(), any(), any())).thenThrow(new TripForbiddenException());
        org.mockito.Mockito.doThrow(new TripForbiddenException()).when(tripService).delete(any(), any());

        for (var request : List.of(
                patch("/api/v1/trips/" + TRIP_ID).with(token(ME)).contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"x\"}"),
                delete("/api/v1/trips/" + TRIP_ID).with(token(ME)))) {
            mockMvc.perform(request)
                    .andExpect(status().isForbidden())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.status").value(403))
                    .andExpect(jsonPath("$.title").value("Forbidden"))
                    .andExpect(jsonPath("$.detail").value("You do not have permission to do this."))
                    .andExpect(jsonPath("$.errors").doesNotExist())
                    .andExpect(content().string(not(containsString(TRIP_ID.toString()))))
                    .andExpect(content().string(not(containsString(ME.toString()))))
                    .andExpect(content().string(not(containsString("Exception"))));
        }
        assertThat(output.getAll()).doesNotContain("TripForbiddenException: ");
    }

    @Test
    void notFoundIsAGenericProblemWithNoOwnershipHint(CapturedOutput output) throws Exception {
        when(tripService.get(any(), any())).thenThrow(new TripNotFoundException());

        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID).with(token(OTHER)))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.title").value("Not Found"))
                .andExpect(jsonPath("$.detail").value("Trip not found."))
                .andExpect(content().string(not(containsString(TRIP_ID.toString()))))
                .andExpect(content().string(not(containsString(OTHER.toString()))))
                .andExpect(content().string(not(containsString(ME.toString()))))
                .andExpect(content().string(not(containsString("Exception"))));
        assertThat(output.getAll()).doesNotContain("TripNotFoundException: ");
    }

    @ParameterizedTest
    @ValueSource(strings = {"not-a-uuid", "1234", "33333333-3333-3333-3333-33333333333", "33333333-3333-3333-3333-3333333333333",
        "3-3-3-3-3", "33333333-3333-3333-3333-33333333333g", "secret-value-xyz"})
    void malformedTripIdIs400WithoutEchoingIt(String id) throws Exception {
        mockMvc.perform(get("/api/v1/trips/" + id).with(token(ME)))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(content().string(not(containsString(id.trim().isEmpty() ? "zzz" : id))))
                .andExpect(content().string(not(containsString("Exception"))))
                .andExpect(content().string(not(containsString("UUID"))));
        verifyNoInteractions(tripService);
    }

    @Test
    void blankTripIdIsA400AndNeverReachesTheService() throws Exception {
        mockMvc.perform(get("/api/v1/trips/%20").with(token(ME))).andExpect(status().isBadRequest());
        verifyNoInteractions(tripService);
    }

    // ---- list

    @Test
    void listReturnsItemsEnvelope() throws Exception {
        when(tripService.list(any())).thenReturn(List.of(trip(TRIP_ID, ME, "A", null), trip(UUID.randomUUID(), ME, "B", "x")));

        mockMvc.perform(get("/api/v1/trips").param("ownerId", OTHER.toString()).with(token(ME)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].name").value("A"))
                .andExpect(jsonPath("$.items[1].name").value("B"))
                .andExpect(jsonPath("$.items[0].ownerId").value(ME.toString()))
                .andExpect(jsonPath("$.items[0].role").value("OWNER"))
                .andExpect(jsonPath("$.items[0].memberCount").value(1));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(tripService).list(jwt.capture());
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
    }

    @Test
    void emptyListIsAnEmptyItemsArray() throws Exception {
        when(tripService.list(any())).thenReturn(List.of());

        mockMvc.perform(get("/api/v1/trips").with(token(ME)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isArray())
                .andExpect(jsonPath("$.items.length()").value(0));
    }

    // ---- framework errors keep the problem+json shape

    @Test
    void postWithWrongContentTypeIs415Problem() throws Exception {
        mockMvc.perform(post("/api/v1/trips").with(token(ME)).contentType(MediaType.TEXT_PLAIN).content(json(valid())))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(415));
        mockMvc.perform(post("/api/v1/trips").with(token(ME)).content(json(valid())))
                .andExpect(status().isUnsupportedMediaType());
        verifyNoInteractions(tripService);
    }

    @Test
    void unsupportedMethodsAre405Problem() throws Exception {
        mockMvc.perform(put("/api/v1/trips").with(token(ME)).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(405));
        mockMvc.perform(put("/api/v1/trips/" + TRIP_ID).with(token(ME)).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isMethodNotAllowed());
        mockMvc.perform(delete("/api/v1/trips").with(token(ME)))
                .andExpect(status().isMethodNotAllowed());
        mockMvc.perform(patch("/api/v1/trips").with(token(ME)).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isMethodNotAllowed());
        mockMvc.perform(post("/api/v1/trips/" + TRIP_ID).with(token(ME)).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isMethodNotAllowed());
        verifyNoInteractions(tripService);
    }

    // ---- PATCH / DELETE

    private org.springframework.test.web.servlet.ResultActions patchTrip(String id, String body) throws Exception {
        return mockMvc.perform(patch("/api/v1/trips/" + id).with(token(ME))
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test
    void patchReturns200WithTheUnchangedTripResponseShapeAndPassesTheParsedPatch() throws Exception {
        when(tripService.update(any(), eq(TRIP_ID), any())).thenReturn(trip(TRIP_ID, ME, "Lisboa", null));

        patchTrip(TRIP_ID.toString(), "{\"name\":\"  Lisboa \",\"description\":null,\"destinationCountry\":\"pt\","
                + "\"ownerId\":\"" + OTHER + "\",\"id\":\"" + OTHER + "\",\"createdAt\":\"1999-01-01T00:00:00Z\","
                + "\"updatedAt\":\"1999-01-01T00:00:00Z\"}")
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.length()").value(13))
                .andExpect(jsonPath("$.role").value("OWNER"))
                .andExpect(jsonPath("$.memberCount").value(1))
                .andExpect(jsonPath("$.id").value(TRIP_ID.toString()))
                .andExpect(jsonPath("$.ownerId").value(ME.toString()))
                .andExpect(jsonPath("$.name").value("Lisboa"))
                .andExpect(jsonPath("$.description").value((Object) null));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        ArgumentCaptor<PatchTripRequest> patch = ArgumentCaptor.forClass(PatchTripRequest.class);
        verify(tripService).update(jwt.capture(), eq(TRIP_ID), patch.capture());
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
        PatchTripRequest p = patch.getValue();
        assertThat(p.has("name")).isTrue();
        assertThat(p.name()).isEqualTo("Lisboa");
        assertThat(p.has("description")).isTrue();
        assertThat(p.description()).isNull();
        assertThat(p.destinationCountry()).isEqualTo("PT");
        assertThat(p.has("destinationCity")).isFalse();
        assertThat(p.has("startDate")).isFalse();
        assertThat(p.has("ownerId")).isFalse();
    }

    @Test
    void patchMapsServiceNotFoundAndValidationTo404And400Problems() throws Exception {
        when(tripService.update(any(), eq(TRIP_ID), any())).thenThrow(new TripNotFoundException());
        patchTrip(TRIP_ID.toString(), "{\"name\":\"x\"}")
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Trip not found."));

        when(tripService.update(any(), eq(TRIP_ID), any())).thenThrow(TripValidationException.noFields());
        patchTrip(TRIP_ID.toString(), "{}")
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("No fields to update."));

        when(tripService.update(any(), eq(TRIP_ID), any())).thenThrow(
                new TripValidationException(List.of(Map.of("field", "name", "message", "must not be blank"))));
        patchTrip(TRIP_ID.toString(), "{\"name\":\"\"}")
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Bad Request"))
                .andExpect(jsonPath("$.errors.length()").value(1))
                .andExpect(jsonPath("$.errors[0].field").value("name"))
                .andExpect(jsonPath("$.errors[0].message").value("must not be blank"));
    }

    @Test
    void patchAndDeleteWithoutATokenAre401Problems() throws Exception {
        mockMvc.perform(patch("/api/v1/trips/" + TRIP_ID).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        mockMvc.perform(delete("/api/v1/trips/" + TRIP_ID))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(tripService);
    }

    @Test
    void patchWithWrongOrMissingContentTypeIs415Problem() throws Exception {
        mockMvc.perform(patch("/api/v1/trips/" + TRIP_ID).with(token(ME)).contentType(MediaType.TEXT_PLAIN).content("{}"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(415));
        mockMvc.perform(patch("/api/v1/trips/" + TRIP_ID).with(token(ME)).content("{}"))
                .andExpect(status().isUnsupportedMediaType());
        verifyNoInteractions(tripService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{not json", "", "[]", "\"x\"", "null", "{\"name\":"})
    void patchWithMalformedOrNonObjectBodyIsGeneric400(String body) throws Exception {
        patchTrip(TRIP_ID.toString(), body)
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.errors").doesNotExist())
                .andExpect(content().string(not(containsString("Exception"))));
        verifyNoInteractions(tripService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"123", "true", "1.5", "[\"a\"]", "{\"a\":1}"})
    void patchWithNonStringTextFieldsIs400OnThatField(String value) throws Exception {
        for (String field : List.of("name", "destinationCity", "destinationCountry", "description")) {
            patchTrip(TRIP_ID.toString(), "{\"" + field + "\":" + value + "}")
                    .andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.errors[0].field").value(field))
                    .andExpect(jsonPath("$.errors[0].message").value("must be a string"));
        }
        verifyNoInteractions(tripService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"2027-04-10T10:00:00Z\"", "20270410", "true", "[2027,4,10]", "\"2027-3-1\"",
        "\"2027-02-30\"", "\"\"", "\" 2027-04-10\"", "\"not a date\""})
    void patchWithNonStrictDatesIs400OnThatFieldWithoutEchoingTheValue(String value) throws Exception {
        for (String field : List.of("startDate", "endDate")) {
            patchTrip(TRIP_ID.toString(), "{\"" + field + "\":" + value + "}")
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.errors.length()").value(1))
                    .andExpect(jsonPath("$.errors[0].field").value(field))
                    .andExpect(jsonPath("$.errors[0].message").value("must be a valid date (yyyy-MM-dd)"))
                    .andExpect(content().string(not(containsString("not a date"))));
        }
        verifyNoInteractions(tripService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"not-a-uuid", "1234", "33333333-3333-3333-3333-33333333333", "3-3-3-3-3",
        "33333333-3333-3333-3333-33333333333g", "secret-value-xyz"})
    void patchAndDeleteWithMalformedIdAre400WithoutEchoingIt(String id) throws Exception {
        patchTrip(id, "{\"name\":\"x\"}")
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Invalid trip id."))
                .andExpect(content().string(not(containsString(id))));
        mockMvc.perform(delete("/api/v1/trips/" + id).with(token(ME)))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Invalid trip id."))
                .andExpect(content().string(not(containsString(id))));
        verifyNoInteractions(tripService);
    }

    @Test
    void deleteReturns204WithNoBodyAndPassesTheTokenAndId() throws Exception {
        mockMvc.perform(delete("/api/v1/trips/" + TRIP_ID).with(token(ME)))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));

        ArgumentCaptor<Jwt> jwt = ArgumentCaptor.forClass(Jwt.class);
        verify(tripService).delete(jwt.capture(), eq(TRIP_ID));
        assertThat(jwt.getValue().getSubject()).isEqualTo(ME.toString());
    }

    @Test
    void deleteOfAMissingOrForeignTripIsTheSame404AsGet() throws Exception {
        org.mockito.Mockito.doThrow(new TripNotFoundException()).when(tripService).delete(any(), any());

        mockMvc.perform(delete("/api/v1/trips/" + TRIP_ID).with(token(OTHER)))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Trip not found."))
                .andExpect(content().string(not(containsString(TRIP_ID.toString()))));
    }

    // ---- unexpected failures

    @Test
    void unexpectedServiceFailureIs500ProblemWithoutLeaks(CapturedOutput output) throws Exception {
        when(tripService.create(any(), any()))
                .thenThrow(new IllegalStateException("jdbc:postgresql://secret-host SQL leak"));
        when(tripService.get(any(), any())).thenThrow(new RuntimeException("boom-secret"));
        when(tripService.list(any())).thenThrow(new RuntimeException("boom-secret"));

        postTrip(json(valid()))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Internal Server Error"))
                .andExpect(jsonPath("$.detail").value("An unexpected error occurred."))
                .andExpect(content().string(not(containsString("secret-host"))));
        mockMvc.perform(get("/api/v1/trips/" + TRIP_ID).with(token(ME)))
                .andExpect(status().isInternalServerError())
                .andExpect(content().string(not(containsString("boom-secret"))));
        mockMvc.perform(get("/api/v1/trips").with(token(ME)))
                .andExpect(status().isInternalServerError())
                .andExpect(content().string(not(containsString("boom-secret"))));
        assertThat(output.getAll()).doesNotContain("secret-host", "boom-secret");
    }
}
