package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.testsupport.TestDatabase;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A trip with a day worth optimizing: from a timed activity at 38.00 north, the untimed ones at .03, .01 and .02, so
 * that near, middle, far is the shortest order.
 */
abstract class DayOrderApplySupport {

    static final JsonMapper JSON = new JsonMapper();
    static final String DATE = "2027-05-02";

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;
    @Autowired
    MockMvc mockMvc;
    @Autowired
    JdbcTemplate jdbc;

    private final List<UUID> users = new ArrayList<>();
    UUID owner;
    UUID member;
    UUID outsider;
    UUID trip;
    UUID anchor;
    UUID far;
    UUID near;
    UUID middle;

    @BeforeEach
    void aDayWorthOptimizing() {
        owner = user();
        member = user();
        outsider = user();
        trip = trip(owner);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
        anchor = activity(trip, DATE, "09:00", 0, 38.0);
        far = activity(trip, DATE, null, 0, 38.03);
        near = activity(trip, DATE, null, 1, 38.01);
        middle = activity(trip, DATE, null, 2, 38.02);
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        users.forEach(id -> jdbc.update("DELETE FROM trips WHERE owner_id = ?", id));
        users.forEach(id -> jdbc.update("DELETE FROM users WHERE id = ?", id));
        users.clear();
    }

    UUID user() {
        UUID id = UUID.randomUUID();
        users.add(id);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        return id;
    }

    UUID trip(UUID by) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'Lisbon', 'PT', date '2027-05-01', date '2027-05-04') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, by);
        return id;
    }

    UUID activity(UUID tripId, String date, String time, int position, double latitude) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, start_time, position, created_by, "
                        + "latitude, longitude, location_source) VALUES (?, ?, 'A', CAST(? AS date), "
                        + "CAST(? AS time), ?, ?, ?, -9.0, 'GEOAPIFY')",
                id, tripId, date, time, position, owner, latitude);
        return id;
    }

    ResultActions send(UUID as, MockHttpServletRequestBuilder request) throws Exception {
        return mockMvc.perform(request.with(jwt().jwt(j -> j.subject(as.toString())
                .claim("email", as + "@example.com"))));
    }

    ResultActions send(UUID as, MockHttpServletRequestBuilder request, String body) throws Exception {
        return send(as, request.contentType(MediaType.APPLICATION_JSON).content(body));
    }

    String url(String route) {
        return "/api/v1/trips/" + trip + "/" + route;
    }

    JsonNode suggestion() throws Exception {
        var response = send(member, post(url("day-order-suggestions")), "{\"date\":\"" + DATE + "\"}").andReturn()
                .getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(200);
        return JSON.readTree(response.getContentAsString());
    }

    /** What a client sends to apply a suggestion. */
    static String application(JsonNode suggestion) {
        return "{\"date\":" + suggestion.get("date") + ",\"activityIds\":" + suggestion.get("proposedIds")
                + ",\"snapshot\":" + suggestion.get("snapshot") + "}";
    }

    /** The status and the body of an answer, as "200 APPLIED", "409 itinerary_changed" or "400". */
    String apply(UUID as, String body) throws Exception {
        var response = send(as, post(url("day-order-applications")), body).andReturn().getResponse();
        String text = response.getContentAsString();
        if (response.getStatus() == 200) {
            return "200 " + JSON.readTree(text).get("outcome").asString();
        }
        JsonNode code = text.isEmpty() ? null : JSON.readTree(text).get("code");
        return response.getStatus() + (code == null ? "" : " " + code.asString());
    }

    /** Every stored column of every activity of the trip: equal means nothing was written. */
    String stored() {
        return jdbc.queryForObject("SELECT coalesce(string_agg(a::text, ',' ORDER BY a.id), '') FROM activities a "
                + "WHERE a.trip_id = ?", String.class, trip);
    }

    List<UUID> untimedOrder() {
        return jdbc.queryForList("SELECT id FROM activities WHERE trip_id = ? AND activity_date = CAST(? AS date) "
                + "AND start_time IS NULL ORDER BY position, id", UUID.class, trip, DATE);
    }
}
