package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.tripsync.testsupport.TestDatabase;
import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import jakarta.persistence.EntityManagerFactory;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The suggestion route against the migrated database: access, requests, what is read, and that nothing changes. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.routing.api-key=",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=3",
        "spring.jpa.properties.hibernate.generate_statistics=true",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class DayOrderApiTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final String BODY = "{\"date\":\"2027-05-02\"}";

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;
    @MockitoSpyBean
    TripChanges changes;
    @Autowired
    MockMvc mockMvc;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    EntityManagerFactory entities;

    private final List<UUID> users = new ArrayList<>();
    private UUID owner;
    private UUID member;
    private UUID outsider;
    private UUID trip;

    @BeforeEach
    void aTripWithAMember() {
        owner = user();
        member = user();
        outsider = user();
        trip = trip(owner);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        users.forEach(id -> jdbc.update("DELETE FROM trips WHERE owner_id = ?", id));
        users.forEach(id -> jdbc.update("DELETE FROM users WHERE id = ?", id));
        users.clear();
    }

    // ---- fixtures

    private UUID user() {
        UUID id = UUID.randomUUID();
        users.add(id);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        return id;
    }

    private UUID trip(UUID by) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'Lisbon', 'PT', date '2027-05-01', date '2027-05-04') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, by);
        return id;
    }

    /** An activity of 2 May at a latitude (longitude -9), or without coordinates. */
    private UUID activity(UUID tripId, String date, String time, int position, Double latitude) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO activities (id, trip_id, title, description, activity_date, start_time, position, "
                        + "created_by, latitude, longitude, location_source) VALUES (?, ?, 'Secrettitle', "
                        + "'Secretdescription', CAST(? AS date), CAST(? AS time), ?, ?, CAST(? AS double precision), "
                        + "CAST(? AS double precision), CAST(? AS varchar))",
                id, tripId, date, time, position, owner, latitude, latitude == null ? null : -9.0,
                latitude == null ? null : "GEOAPIFY");
        return id;
    }

    private UUID untimed(int position, double latitude) {
        return activity(trip, "2027-05-02", null, position, latitude);
    }

    private ResultActions send(UUID as, MockHttpServletRequestBuilder request) throws Exception {
        return mockMvc.perform(request.with(jwt().jwt(j -> j.subject(as.toString())
                .claim("email", as + "@example.com"))));
    }

    private ResultActions send(UUID as, MockHttpServletRequestBuilder request, String body) throws Exception {
        return send(as, request.contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private static String url(UUID tripId) {
        return "/api/v1/trips/" + tripId + "/day-order-suggestions";
    }

    private ResultActions suggest(UUID as, String body) throws Exception {
        return send(as, post(url(trip)), body);
    }

    private JsonNode suggestion(String body) throws Exception {
        ResultActions result = suggest(member, body);
        assertThat(status(result)).as(text(result)).isEqualTo(200);
        return JSON.readTree(text(result));
    }

    private static int status(ResultActions result) {
        return result.andReturn().getResponse().getStatus();
    }

    private static String text(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString();
    }

    private static List<String> strings(JsonNode array) {
        List<String> values = new ArrayList<>();
        array.forEach(v -> values.add(v.asString()));
        return values;
    }

    private static List<String> ids(UUID... ids) {
        return java.util.Arrays.stream(ids).map(UUID::toString).toList();
    }

    private String fingerprint() {
        return jdbc.queryForObject("SELECT concat_ws('|', "
                + "(SELECT string_agg(a::text, ',' ORDER BY a.id) FROM activities a WHERE a.trip_id = t.id), "
                + "t::text) FROM trips t WHERE t.id = ?", String.class, trip);
    }

    // ---- access and requests

    @Test
    void aStrangerARemovedMemberAndAMissingTripGetTheSameNotFoundWhateverTheBody() throws Exception {
        ResultActions stranger = suggest(outsider, BODY);
        UUID missing = UUID.randomUUID();
        ResultActions nothing = send(outsider, post(url(missing)), "not even json");

        assertThat(status(stranger)).isEqualTo(404);
        assertThat(status(nothing)).isEqualTo(404);
        assertThat(text(stranger).replace(trip.toString(), "ID"))
                .isEqualTo(text(nothing).replace(missing.toString(), "ID"))
                .contains("Trip not found.");

        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);
        assertThat(status(suggest(member, BODY))).isEqualTo(404);
    }

    @Test
    void withoutATokenABadIdAndOtherMethodsAreRefused() throws Exception {
        assertThat(status(mockMvc.perform(post(url(trip)).contentType(MediaType.APPLICATION_JSON).content(BODY))))
                .isEqualTo(401);
        assertThat(status(send(owner, post("/api/v1/trips/3-3-3-3-3/day-order-suggestions"), BODY))).isEqualTo(400);
        assertThat(status(send(owner, get(url(trip))))).isEqualTo(405);
        assertThat(status(send(owner, put(url(trip)), BODY))).isEqualTo(405);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "", "[]", "null", "{", "{} {}", "{\"date\":\"2027-05-02\",\"date\":\"2027-05-03\"}", "{}",
            "{\"date\":null}", "{\"date\":20270502}", "{\"date\":\"2027-02-30\"}", "{\"date\":\"2027-5-2\"}",
            "{\"date\":\"+12027-05-02\"}", "{\"date\":\"2027-05-02\",\"secret\":1}",
            "{\"date\":\"2027-05-02\",\"startActivityId\":\"3-3-3-3-3\"}",
            "{\"date\":\"2027-05-02\",\"startActivityId\":7}"
    })
    void aMalformedOrInvalidBodyIsABadRequestThatRepeatsNothing(String body) throws Exception {
        ResultActions result = suggest(member, body);

        assertThat(status(result)).isEqualTo(400);
        assertThat(text(result)).doesNotContain("secret").doesNotContain("3-3-3-3-3").doesNotContain("2027-02-30");
    }

    @Test
    void anOversizedBodyIsRefused() throws Exception {
        String body = BODY.replace("}", " ".repeat(DayOrderRequest.MAX_BODY_BYTES) + "}");

        assertThat(status(suggest(member, body))).isEqualTo(400);
    }

    @Test
    void aRequestedStartComesFirstInTheAnswer() throws Exception {
        activity(trip, "2027-05-02", "09:00", 0, 38.0);
        UUID three = untimed(0, 38.03);
        UUID ten = untimed(1, 38.10);
        UUID two = untimed(2, 38.02);
        UUID nine = untimed(3, 38.09);

        assertThat(strings(suggestion(BODY).get("proposedIds"))).isEqualTo(ids(two, three, nine, ten));
        assertThat(strings(suggestion("{\"date\":\"2027-05-02\",\"startActivityId\":\"" + ten + "\"}")
                .get("proposedIds"))).isEqualTo(ids(ten, nine, three, two));
    }

    @Test
    void aStartThatCannotMoveOnThatDayGetsOneAnswerWhateverItIs() throws Exception {
        untimed(0, 38.0);
        UUID timed = activity(trip, "2027-05-02", "09:00", 1, 38.0);
        UUID otherDay = activity(trip, "2027-05-03", null, 0, 38.0);
        UUID done = untimed(2, 38.0);
        jdbc.update("UPDATE activities SET status = 'COMPLETED' WHERE id = ?", done);
        UUID otherTrip = trip(outsider);
        UUID foreign = activity(otherTrip, "2027-05-02", null, 0, 38.0);
        List<String> answers = new ArrayList<>();

        for (UUID start : List.of(timed, otherDay, done, foreign, UUID.randomUUID())) {
            ResultActions result = suggest(member,
                    "{\"date\":\"2027-05-02\",\"startActivityId\":\"" + start + "\"}");
            assertThat(status(result)).isEqualTo(400);
            answers.add(text(result));
        }

        assertThat(answers).containsOnly(answers.getFirst());
        assertThat(answers.getFirst()).contains("startActivityId");
    }

    // ---- content

    @Test
    void theStoredDayBecomesASuggestionWithoutAnyOfItsText() throws Exception {
        // Inserted out of order: position, then id, decides, as in the itinerary.
        UUID near = untimed(5, 38.01);
        UUID far = untimed(1, 38.03);
        UUID lunch = activity(trip, "2027-05-02", "13:00", 9, 38.0);
        UUID breakfast = activity(trip, "2027-05-02", "08:00", 7, 39.0);
        UUID middle = untimed(3, 38.02);
        activity(trip, "2027-05-03", null, 0, 38.0);
        jdbc.update("UPDATE activities SET version = 4 WHERE id = ?", middle);
        // Another trip's activities of the same day never show.
        activity(trip(outsider), "2027-05-02", null, 0, 38.0);

        ResultActions result = suggest(member, BODY);
        JsonNode answer = JSON.readTree(text(result));

        assertThat(answer.get("status").asString()).isEqualTo("SUGGESTED");
        assertThat(answer.get("date").asString()).isEqualTo("2027-05-02");
        assertThat(answer.get("anchorActivityId").asString()).isEqualTo(lunch.toString());
        assertThat(strings(answer.get("currentIds"))).isEqualTo(ids(far, middle, near));
        assertThat(strings(answer.get("proposedIds"))).isEqualTo(ids(near, middle, far));
        assertThat(answer.get("distanceBasis").asString()).isEqualTo("STRAIGHT_LINE");
        assertThat(answer.get("savedMeters").asLong()).isPositive();
        assertThat(answer.get("snapshot")).isEqualTo(JSON.readTree("""
                [{"activityId":"%s","version":0},{"activityId":"%s","version":0},{"activityId":"%s","version":0},
                 {"activityId":"%s","version":4},{"activityId":"%s","version":0}]
                """.formatted(breakfast, lunch, far, middle, near)));
        assertThat(text(result)).doesNotContain("Secret").doesNotContain("@example.com");
    }

    @Test
    void theProposedIdsAreExactlyWhatTheOrderRouteAcceptsAndTheItineraryThenShowsThem() throws Exception {
        UUID far = untimed(0, 38.03);
        UUID cancelled = untimed(1, 39.0);
        jdbc.update("UPDATE activities SET status = 'CANCELLED' WHERE id = ?", cancelled);
        UUID near = untimed(2, 38.01);
        activity(trip, "2027-05-02", "09:00", 3, 38.0);
        JsonNode answer = suggestion(BODY);
        assertThat(strings(answer.get("proposedIds"))).isEqualTo(ids(near, cancelled, far));

        ResultActions applied = send(member, put("/api/v1/trips/" + trip + "/activities/order"),
                "{\"date\":\"2027-05-02\",\"activityIds\":" + answer.get("proposedIds") + "}");

        assertThat(status(applied)).isEqualTo(204);
        JsonNode after = suggestion(BODY);
        assertThat(after.get("currentIds")).isEqualTo(answer.get("proposedIds"));
        assertThat(after.get("currentMeters")).isEqualTo(answer.get("proposedMeters"));
        assertThat(after.get("status").asString()).isEqualTo("NO_IMPROVEMENT");
    }

    @Test
    void anEditThatChangesAnInputChangesTheSnapshotEvenWithTheSameIds() throws Exception {
        UUID first = untimed(0, 38.0);
        untimed(1, 38.02);
        JsonNode before = suggestion(BODY);

        assertThat(status(send(member, patch("/api/v1/trips/" + trip + "/activities/" + first),
                "{\"version\":0,\"status\":\"COMPLETED\"}"))).isEqualTo(200);
        JsonNode after = suggestion(BODY);

        assertThat(after.get("currentIds")).isEqualTo(before.get("currentIds"));
        assertThat(after.get("snapshot")).isNotEqualTo(before.get("snapshot"));
    }

    @Test
    void adayOutsideTheTripDatesIsAnsweredLikeAnyOther() throws Exception {
        activity(trip, "2027-06-01", null, 0, 38.0);

        assertThat(suggestion("{\"date\":\"2027-06-01\"}").get("reason").asString())
                .isEqualTo("NOTHING_TO_REORDER");
        assertThat(suggestion("{\"date\":\"1999-01-01\",\"startActivityId\":null}").get("currentIds")).isEmpty();
    }

    // ---- no side effects, bounded work

    @Test
    void askingChangesNothingAndAnnouncesNothing() throws Exception {
        untimed(0, 38.03);
        untimed(1, 38.01);
        activity(trip, "2027-05-02", "09:00", 2, 38.0);
        String before = fingerprint();
        clearInvocations(changes);

        assertThat(suggestion(BODY).get("status").asString()).isEqualTo("SUGGESTED");
        suggest(outsider, BODY);

        assertThat(fingerprint()).isEqualTo(before);
        verify(changes, never()).changed(any(), any(TripArea[].class));
    }

    @Test
    void theLargestDayIsAnsweredWithTheSameStatementsAsASmallOne() throws Exception {
        untimed(0, 38.0);
        var statistics = entities.unwrap(SessionFactory.class).getStatistics();
        statistics.clear();
        suggestion(BODY);
        long forOne = statistics.getPrepareStatementCount();

        // 500 activities, the application's limit, all on one day and without a time.
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, position, created_by, latitude, "
                + "longitude, location_source) SELECT gen_random_uuid(), ?, 'A', date '2027-05-02', n, ?, "
                + "38.7 + (n * 37 % 101) * 0.001, -9.2 + (n * 53 % 97) * 0.001, 'GEOAPIFY' "
                + "FROM generate_series(1, 499) n", trip, owner);
        statistics.clear();
        JsonNode answer = suggestion(BODY);

        assertThat(statistics.getPrepareStatementCount()).isEqualTo(forOne).isBetween(1L, 3L);
        assertThat(answer.get("method").asString()).isEqualTo("HEURISTIC");
        assertThat(answer.get("proposedIds")).hasSize(500);
        assertThat(answer.get("proposedMeters").asLong()).isLessThan(answer.get("currentMeters").asLong());
    }
}
