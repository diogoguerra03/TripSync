package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.tripsync.testsupport.TestDatabase;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripArea;
import jakarta.persistence.EntityManagerFactory;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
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

/** The insights route against the migrated database: access, what is read, the body, and that nothing changes. */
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
class InsightApiTest {

    private static final JsonMapper JSON = new JsonMapper();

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
    void aTripOfFourDaysWithAMember() {
        owner = user();
        member = user();
        outsider = user();
        trip = trip(owner);
        join(trip, member);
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
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Secretname')", id,
                id + "@example.com");
        return id;
    }

    private UUID trip(UUID by) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'Secrettrip', 'C', 'PT', date '2027-05-01', "
                + "date '2027-05-04') RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, by);
        return id;
    }

    private void join(UUID tripId, UUID userId) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", tripId, userId);
    }

    private UUID activity(UUID tripId, String date, String start, String end, String status, Double latitude) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO activities (id, trip_id, title, description, activity_date, start_time, end_time, "
                        + "status, position, created_by, latitude, longitude, location_source) VALUES (?, ?, "
                        + "'Secrettitle', 'Secretdescription', CAST(? AS date), CAST(? AS time), CAST(? AS time), ?, "
                        + "0, ?, CAST(? AS double precision), CAST(? AS double precision), CAST(? AS varchar))",
                id, tripId, date, start, end, status, owner, latitude, latitude == null ? null : -9.0,
                latitude == null ? null : "GEOAPIFY");
        return id;
    }

    private UUID booking(UUID tripId, String category, String status, String start, String end, UUID activity) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO bookings (id, trip_id, category, status, title, confirmation_ref, notes, url, "
                        + "start_date, end_date, activity_id, created_by) VALUES (?, ?, ?, ?, 'Secretbooking', "
                        + "'SECRETREF', 'Secretnotes', 'https://example.com/secret', CAST(? AS date), "
                        + "CAST(? AS date), ?, ?)",
                id, tripId, category, status, start, end, activity, owner);
        return id;
    }

    private ResultActions send(UUID as, MockHttpServletRequestBuilder request) throws Exception {
        return mockMvc.perform(request.with(jwt().jwt(j -> j.subject(as.toString())
                .claim("email", as + "@example.com"))));
    }

    private ResultActions send(UUID as, MockHttpServletRequestBuilder request, String body) throws Exception {
        return send(as, request.contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private String url(UUID tripId) {
        return "/api/v1/trips/" + tripId + "/insights";
    }

    private static int status(ResultActions result) {
        return result.andReturn().getResponse().getStatus();
    }

    private static String text(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString();
    }

    private JsonNode insights(UUID as) throws Exception {
        ResultActions result = send(as, get(url(trip)));
        assertThat(status(result)).isEqualTo(200);
        return JSON.readTree(text(result));
    }

    private List<String> codes(JsonNode response) {
        List<String> codes = new ArrayList<>();
        response.get("insights").forEach(i -> codes.add(i.get("code").asString()));
        return codes;
    }

    private JsonNode first(JsonNode response, String code) {
        for (JsonNode insight : response.get("insights")) {
            if (insight.get("code").asString().equals(code)) {
                return insight;
            }
        }
        throw new AssertionError("no " + code);
    }

    // ---- access

    @Test
    void everyMemberReadsTheSameAnswer() throws Exception {
        activity(trip, "2027-05-01", null, null, "PLANNED", null);

        assertThat(insights(owner)).isEqualTo(insights(member));
    }

    @Test
    void aStrangerAndAMissingTripGetTheSameNotFound() throws Exception {
        activity(trip, "2027-05-01", null, null, "PLANNED", null);
        ResultActions stranger = send(outsider, get(url(trip)));
        UUID missing = UUID.randomUUID();
        ResultActions nothing = send(outsider, get(url(missing)));

        assertThat(status(stranger)).isEqualTo(404);
        assertThat(status(nothing)).isEqualTo(404);
        assertThat(text(stranger).replace(trip.toString(), "ID"))
                .isEqualTo(text(nothing).replace(missing.toString(), "ID"))
                .contains("Trip not found.").doesNotContain("insights");
    }

    @Test
    void aRemovedMemberLosesAccess() throws Exception {
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);

        assertThat(status(send(member, get(url(trip))))).isEqualTo(404);
    }

    @Test
    void withoutATokenItIsUnauthorizedAndABadIdIsRefused() throws Exception {
        assertThat(status(mockMvc.perform(get(url(trip))))).isEqualTo(401);
        ResultActions bad = send(owner, get("/api/v1/trips/3-3-3-3-3/insights"));
        assertThat(status(bad)).isEqualTo(400);
        assertThat(text(bad)).doesNotContain("3-3-3-3-3\"").contains("Invalid trip id.");
    }

    @Test
    void theRouteOnlyReads() throws Exception {
        assertThat(status(send(owner, post(url(trip)), "{}"))).isEqualTo(405);
        assertThat(status(send(owner, put(url(trip)), "{}"))).isEqualTo(405);
    }

    // ---- content

    @Test
    void anEmptyTripAnswersAnEmptyList() throws Exception {
        assertThat(text(send(member, get(url(trip)))))
                .isEqualTo("{\"insights\":[],\"total\":0,\"truncated\":false}");
    }

    @Test
    void storedRecordsBecomeCodesAndDetailsWithoutAnyOfTheirText() throws Exception {
        UUID late = activity(trip, "2027-05-01", "22:00", "02:00", "PLANNED", 38.0);
        UUID early = activity(trip, "2027-05-02", "01:00", null, "PLANNED", 41.0);
        UUID far = activity(trip, "2027-05-02", "09:00", null, "PLANNED", 38.0);
        activity(trip, "2027-05-02", "08:00", "10:00", "CANCELLED", 38.0);
        UUID outside = activity(trip, "2027-05-09", null, null, "PLANNED", null);
        UUID dinner = booking(trip, "RESTAURANT", "BOOKED", "2027-05-03", null, far);
        UUID dropped = booking(trip, "ACTIVITY", "CANCELLED", "2027-05-01", null, late);
        booking(trip, "ACCOMMODATION", "BOOKED", "2027-05-01", "2027-05-02", null);
        // Another trip's records never show.
        UUID other = trip(outsider);
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, position, created_by) "
                + "VALUES (gen_random_uuid(), ?, 'A', date '2027-05-09', 0, ?)", other, outsider);
        booking(other, "ACCOMMODATION", "BOOKED", "2027-05-02", "2027-05-04", null);

        ResultActions result = send(member, get(url(trip)));
        JsonNode response = JSON.readTree(text(result));

        assertThat(codes(response)).containsExactly("ACTIVITY_OUTSIDE_TRIP_DATES",
                "CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY", "BOOKING_DATE_MISMATCH", "OVERLAPPING_ACTIVITIES",
                "NIGHTS_WITHOUT_ACCOMMODATION", "EMPTY_DAYS", "LONG_DISTANCE_BETWEEN_ACTIVITIES");
        assertThat(response.get("total").asInt()).isEqualTo(7);
        assertThat(first(response, "ACTIVITY_OUTSIDE_TRIP_DATES").get("activityIds").get(0).asString())
                .isEqualTo(outside.toString());
        assertThat(first(response, "CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY").get("bookingIds").get(0).asString())
                .isEqualTo(dropped.toString());
        assertThat(first(response, "BOOKING_DATE_MISMATCH")).isEqualTo(JSON.readTree("""
                {"code":"BOOKING_DATE_MISMATCH","severity":"WARNING","date":"2027-05-02","dates":[],
                 "activityIds":["%s"],"bookingIds":["%s"],
                 "details":{"activityDate":"2027-05-02","bookingStartDate":"2027-05-03","bookingEndDate":null}}
                """.formatted(far, dinner)));
        assertThat(first(response, "OVERLAPPING_ACTIVITIES")).isEqualTo(JSON.readTree("""
                {"code":"OVERLAPPING_ACTIVITIES","severity":"WARNING","date":"2027-05-02","dates":[],
                 "activityIds":["%s","%s"],"bookingIds":[],
                 "details":{"firstEndsAt":"2027-05-02T02:00:00","secondStartsAt":"2027-05-02T01:00:00",
                            "overlapMinutes":60}}
                """.formatted(late, early)));
        assertThat(first(response, "NIGHTS_WITHOUT_ACCOMMODATION").get("dates"))
                .isEqualTo(JSON.readTree("[\"2027-05-02\",\"2027-05-03\"]"));
        assertThat(first(response, "EMPTY_DAYS").get("dates"))
                .isEqualTo(JSON.readTree("[\"2027-05-04\"]"));
        assertThat(first(response, "LONG_DISTANCE_BETWEEN_ACTIVITIES").get("details").get("basis").asString())
                .isEqualTo("STRAIGHT_LINE");
        assertThat(text(result)).doesNotContainIgnoringCase("secret").doesNotContain("@example.com");
        assertThat(result.andReturn().getResponse().getHeader("Cache-Control")).contains("no-store");
    }

    @Test
    void storedStatusAndCategoryReachTheRules() throws Exception {
        activity(trip, "2027-05-09", null, null, "COMPLETED", null);
        activity(trip, "2027-05-01", "09:00", null, "PLANNED", 38.0);
        UUID transfer = activity(trip, "2027-05-01", "10:00", null, "PLANNED", 41.0);
        jdbc.update("UPDATE activities SET category = 'TRANSPORT' WHERE id = ?", transfer);

        assertThat(codes(insights(member))).containsExactly("EMPTY_DAYS");
    }

    @Test
    void theBudgetAgreesWithTheFinanceSummary() throws Exception {
        UUID person = prepare(trip, owner);
        expense(person, 700);
        String deleted = expense(person, 5_000);
        assertThat(status(send(owner,
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                        "/api/v1/trips/" + trip + "/expenses/" + deleted)))).isEqualTo(204);
        expense(person, 400);
        jdbc.update("UPDATE trips SET budget_minor = 1100 WHERE id = ?", trip);
        // Another trip's spending counts for nothing here.
        UUID other = trip(outsider);
        UUID stranger = prepare(other, outsider);
        expense(other, outsider, stranger, 999_999, "EUR");

        assertThat(codes(insights(member))).doesNotContain("BUDGET_EXCEEDED");
        assertThat(summary().get("overBudget").asBoolean()).isFalse();

        jdbc.update("UPDATE trips SET budget_minor = 1000 WHERE id = ?", trip);

        JsonNode details = first(insights(member), "BUDGET_EXCEEDED").get("details");
        assertThat(details).isEqualTo(JSON.readTree(
                "{\"currency\":\"EUR\",\"budgetMinor\":1000,\"spentMinor\":1100,\"overByMinor\":100}"));
        assertThat(summary().get("totalSpentMinor").asLong()).isEqualTo(1100);
        assertThat(summary().get("overBudget").asBoolean()).isTrue();
    }

    @Test
    void theBudgetIsInTheTripsOwnCurrency() throws Exception {
        jdbc.update("UPDATE trips SET currency = 'JPY', budget_minor = 1 WHERE id = ?", trip);
        assertThat(codes(insights(member))).isEmpty();
        expense(trip, owner, prepare(trip, owner), 12, "JPY");

        assertThat(first(insights(member), "BUDGET_EXCEEDED").get("details").get("currency").asString())
                .isEqualTo("JPY");
    }

    private JsonNode summary() throws Exception {
        return JSON.readTree(text(send(member, get("/api/v1/trips/" + trip + "/finance"))));
    }

    /** The participant identity of the trip's owner. */
    private UUID prepare(UUID tripId, UUID by) throws Exception {
        JsonNode items = JSON
                .readTree(text(send(by, post("/api/v1/trips/" + tripId + "/finance/participants/prepare"))))
                .get("items");
        return UUID.fromString(items.get(0).get("participantId").asString());
    }

    private String expense(UUID person, long amount) throws Exception {
        return expense(trip, owner, person, amount, "EUR");
    }

    private String expense(UUID tripId, UUID by, UUID person, long amount, String currency) throws Exception {
        ResultActions result = send(by, post("/api/v1/trips/" + tripId + "/expenses"), JSON.writeValueAsString(
                Map.of("clientKey", UUID.randomUUID().toString(), "currency", currency, "description", "Dinner",
                        "category", "FOOD_AND_DRINK", "amountMinor", amount, "date", "2027-05-02",
                        "payerParticipantId", person.toString(), "splitMethod", "EQUAL",
                        "shares", List.of(Map.of("participantId", person.toString())))));
        assertThat(status(result)).as(text(result)).isEqualTo(201);
        return JSON.readTree(text(result)).get("id").asString();
    }

    // ---- no side effects, bounded work

    @Test
    void readingChangesNothingAndAnnouncesNothing() throws Exception {
        UUID activity = activity(trip, "2027-05-01", "10:00", "11:00", "PLANNED", null);
        booking(trip, "RESTAURANT", "CANCELLED", "2027-05-01", null, activity);
        String before = fingerprint();
        clearInvocations(changes);

        insights(member);
        send(outsider, get(url(trip)));

        assertThat(fingerprint()).isEqualTo(before);
        verify(changes, never()).changed(any(), any(TripArea[].class));
    }

    private String fingerprint() {
        return jdbc.queryForObject("SELECT concat_ws('|', "
                + "(SELECT string_agg(a::text, ',' ORDER BY a.id) FROM activities a WHERE a.trip_id = t.id), "
                + "(SELECT string_agg(b::text, ',' ORDER BY b.id) FROM bookings b WHERE b.trip_id = t.id), "
                + "(SELECT count(*) FROM trip_participants p WHERE p.trip_id = t.id), t::text) "
                + "FROM trips t WHERE t.id = ?", String.class, trip);
    }

    @Test
    void theLargestTripTakesTheSameFewStatementsAndABoundedAnswer() throws Exception {
        activity(trip, "2027-05-01", "10:00", "11:00", "PLANNED", null);
        var statistics = entities.unwrap(SessionFactory.class).getStatistics();
        statistics.clear();
        insights(member);
        long forOne = statistics.getPrepareStatementCount();

        // 500 activities and 200 bookings, the application's limits.
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, start_time, end_time, position, "
                + "created_by) SELECT gen_random_uuid(), ?, 'A', date '2027-05-01' + (n % 4), time '10:00', "
                + "time '11:00', n, ? FROM generate_series(1, 499) n", trip, owner);
        jdbc.update("INSERT INTO bookings (id, trip_id, category, status, title, start_date, activity_id, "
                + "created_by) SELECT gen_random_uuid(), ?, 'RESTAURANT', 'BOOKED', 'B', date '2027-06-01', a.id, ? "
                + "FROM activities a WHERE a.trip_id = ? ORDER BY a.id LIMIT 200", trip, owner, trip);
        statistics.clear();
        ResultActions result = send(member, get(url(trip)));
        long forMany = statistics.getPrepareStatementCount();

        assertThat(forMany).isEqualTo(forOne).isBetween(1L, 5L);
        JsonNode response = JSON.readTree(text(result));
        assertThat(response.get("insights")).hasSize(InsightRules.MAX_INSIGHTS);
        assertThat(response.get("total").asInt()).isGreaterThan(600);
        assertThat(response.get("truncated").asBoolean()).isTrue();
        assertThat(text(result).length()).isLessThan(200_000);
    }
}
