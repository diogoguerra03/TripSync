package com.tripsync.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.testsupport.TestDatabase;
import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** What reaches the live streams when a suggested order is applied: one itinerary change, after the commit. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.routing.api-key=",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=4",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class DayOrderApplyEventsTest {

    private static final JsonMapper JSON = new JsonMapper();

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;
    @MockitoSpyBean
    RealtimeHub hub;
    @MockitoSpyBean
    TripChanges changes;
    @Autowired
    MockMvc mockMvc;
    @Autowired
    JdbcTemplate jdbc;

    private final UUID owner = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();
    private final List<UUID> untimed = new ArrayList<>();

    @BeforeEach
    void aDayWorthOptimizing() {
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", owner, owner + "@example.com");
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'Lisbon', 'PT', date '2027-05-01', date '2027-05-04') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner);
        activity("09:00", 0, 38.0);
        untimed.add(activity(null, 0, 38.03));
        untimed.add(activity(null, 1, 38.01));
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        jdbc.update("DELETE FROM trips WHERE owner_id = ?", owner);
        jdbc.update("DELETE FROM users WHERE id = ?", owner);
    }

    private UUID activity(String time, int position, double latitude) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, start_time, position, created_by, "
                        + "latitude, longitude, location_source) VALUES (?, ?, 'A', date '2027-05-02', "
                        + "CAST(? AS time), ?, ?, ?, -9.0, 'GEOAPIFY')", id, trip, time, position, owner, latitude);
        return id;
    }

    private String call(String route, String body) throws Exception {
        var response = mockMvc.perform(post("/api/v1/trips/" + trip + "/" + route)
                .contentType(MediaType.APPLICATION_JSON).content(body)
                .with(jwt().jwt(j -> j.subject(owner.toString()).claim("email", owner + "@example.com"))))
                .andReturn().getResponse();
        return response.getStatus() + " " + response.getContentAsString();
    }

    private String application() throws Exception {
        JsonNode suggestion = JSON.readTree(call("day-order-suggestions", "{\"date\":\"2027-05-02\"}").substring(4));
        return "{\"date\":\"2027-05-02\",\"activityIds\":" + suggestion.get("proposedIds") + ",\"snapshot\":"
                + suggestion.get("snapshot") + "}";
    }

    /** Positions as another connection sees them, so only what is committed. */
    private List<UUID> committedOrder() {
        return CompletableFuture.supplyAsync(() -> jdbc.queryForList("SELECT id FROM activities WHERE trip_id = ? "
                        + "AND start_time IS NULL ORDER BY position, id", UUID.class, trip))
                .orTimeout(20, TimeUnit.SECONDS).join();
    }

    @Test
    void exactlyOneItineraryChangeIsDeliveredAndOnlyOnceTheOrderIsCommitted() throws Exception {
        String body = application();
        List<List<UUID>> seenAtDelivery = new ArrayList<>();
        doAnswer(invocation -> {
            seenAtDelivery.add(committedOrder());
            return invocation.callRealMethod();
        }).when(hub).changed(any(), any());
        clearInvocations(hub);

        assertThat(call("day-order-applications", body)).startsWith("200").contains("APPLIED");
        assertThat(call("day-order-applications", body)).contains("ALREADY_IN_PLACE");
        assertThat(call("day-order-applications", body.replace(untimed.get(1).toString(), UUID.randomUUID()
                .toString()))).startsWith("409");

        verify(hub, times(1)).changed(trip, EnumSet.of(TripArea.ITINERARY));
        verify(hub, times(1)).changed(any(), any());
        assertThat(seenAtDelivery).containsExactly(untimed.reversed());
    }

    @Test
    void nothingIsDeliveredForARejectedOrRolledBackApplication() throws Exception {
        String body = application();
        clearInvocations(hub);

        assertThat(call("day-order-applications", "{}")).startsWith("400");
        doAnswer(invocation -> {
            invocation.callRealMethod();
            throw new IllegalStateException("fails before the commit");
        }).when(changes).changed(any(), any(TripArea[].class));
        assertThat(call("day-order-applications", body)).startsWith("500");

        verify(hub, never()).changed(any(), any());
        assertThat(committedOrder()).containsExactlyElementsOf(untimed);
    }
}
