package com.tripsync.routing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.common.GeoapifyGate;
import com.tripsync.testsupport.TestDatabase;
import com.zaxxer.hikari.HikariDataSource;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * The endpoint against real PostgreSQL memberships and activities, with the provider mocked: who may ask, which legs
 * come from the stored itinerary, what is held while the provider is asked, and what changes meanwhile.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=fake-test-key", // search must reach its limits
        "tripsync.routing.api-key=",
        "tripsync.places.global-per-second=100",
        "tripsync.routing.per-user-requests-per-minute=300",
        "tripsync.routing.request-deadline=1s",
        "spring.datasource.hikari.maximum-pool-size=3",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class RouteDatabaseTest {

    private static final String BODY = "{\"date\":\"2027-05-02\"}";

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @MockitoBean
    RoutingProvider provider;

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    DataSource dataSource;

    @Autowired
    GeoapifyGate gate;

    private final UUID owner = UUID.randomUUID();
    private final UUID member = UUID.randomUUID();
    private final UUID outsider = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();

    private final List<String> held = new ArrayList<>();
    private volatile Runnable meanwhile = () -> { };

    // Positions differ from test to test: the cache lives as long as the application.
    private static int base;
    private double latitude;

    @BeforeEach
    void tripWithAnOwnerAndAMember() throws SQLException {
        latitude = 10 + (base++) * 0.5;
        for (UUID id : new UUID[] {owner, member, outsider}) {
            jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        }
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'Paris', 'FR', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
        HikariDataSource pool = dataSource.unwrap(HikariDataSource.class);
        when(provider.available()).thenReturn(true);
        when(provider.route(any(), any(), any())).thenAnswer(call -> {
            held.add(TransactionSynchronizationManager.isActualTransactionActive() + "/"
                    + pool.getHikariPoolMXBean().getActiveConnections());
            meanwhile.run();
            return Optional.of(RoutingTestSupport.route(100, 3600));
        });
    }

    @AfterEach
    void deleteOnlyWhatThisTestCreated() {
        jdbc.update("DELETE FROM activities WHERE trip_id = ?", trip);
        jdbc.update("DELETE FROM trips WHERE id = ?", trip);
        for (UUID id : new UUID[] {owner, member, outsider}) {
            jdbc.update("DELETE FROM users WHERE id = ?", id);
        }
    }

    private UUID activity(String date, String start, String status, int position, Double offset) {
        UUID id = UUID.randomUUID();
        Double lat = offset == null ? null : latitude + offset;
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, start_time, status, position, "
                        + "created_by, latitude, longitude, location_source) VALUES (?, ?, 'A', CAST(? AS date), "
                        + "CAST(? AS time), ?, ?, ?, CAST(? AS double precision), CAST(? AS double precision), "
                        + "CAST(? AS varchar))",
                id, trip, date, start, status, position, owner, lat, lat == null ? null : 5.0,
                lat == null ? null : "GEOAPIFY");
        return id;
    }

    private ResultActions routes(UUID user, UUID inTrip, String body) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + inTrip + "/routes")
                .with(jwt().jwt(j -> j.subject(user.toString()))).content(body));
    }

    private static String text(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8)
                .replaceAll("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", "<id>");
    }

    @Test
    void membersGetTheLegsOfTheDayInItineraryOrderWithNothingHeld() throws Exception {
        UUID untimedLast = activity("2027-05-02", null, "PLANNED", 1, 0.003);
        UUID late = activity("2027-05-02", "10:30", "COMPLETED", 0, 0.002);
        UUID untimedFirst = activity("2027-05-02", null, "PLANNED", 0, null);
        UUID early = activity("2027-05-02", "10:00", "PLANNED", 0, 0.001);
        activity("2027-05-02", "10:15", "CANCELLED", 0, 0.009);
        activity("2027-05-03", "09:00", "PLANNED", 0, 0.007);
        activity(null, null, "PLANNED", 0, 0.008);

        routes(owner, trip, BODY).andExpect(status().isOk())
                .andExpect(jsonPath("$.date").value("2027-05-02"))
                .andExpect(jsonPath("$.legs.length()").value(3))
                .andExpect(jsonPath("$.legs[0].fromActivityId").value(early.toString()))
                .andExpect(jsonPath("$.legs[0].toActivityId").value(late.toString()))
                .andExpect(jsonPath("$.legs[0].status").value("OK"))
                .andExpect(jsonPath("$.legs[0].mode").value("WALK"))
                .andExpect(jsonPath("$.legs[0].durationSeconds").value(3600))
                .andExpect(jsonPath("$.legs[0].geometry.type").value("LineString"))
                .andExpect(jsonPath("$.legs[0].warning.type").value("INSUFFICIENT_TIME"))
                .andExpect(jsonPath("$.legs[0].warning.availableSeconds").value(1800))
                .andExpect(jsonPath("$.legs[1].toActivityId").value(untimedFirst.toString()))
                .andExpect(jsonPath("$.legs[1].status").value("MISSING_LOCATION"))
                .andExpect(jsonPath("$.legs[2].toActivityId").value(untimedLast.toString()))
                .andExpect(jsonPath("$.legs[2].status").value("MISSING_LOCATION"));
        routes(member, trip, BODY).andExpect(status().isOk());

        assertThat(held).containsExactly("false/0"); // the second request came from the cache
    }

    @Test
    void outsidersRemovedMembersAndUnknownTripsGetTheSame404AndReachNoProvider() throws Exception {
        activity("2027-05-02", null, "PLANNED", 0, 0.001);
        activity("2027-05-02", null, "PLANNED", 1, 0.002);
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);

        String unknown = text(routes(owner, UUID.randomUUID(), BODY).andExpect(status().isNotFound()));
        for (UUID stranger : new UUID[] {outsider, member}) {
            assertThat(text(routes(stranger, trip, BODY).andExpect(status().isNotFound()))).isEqualTo(unknown);
            routes(stranger, trip, "nonsense").andExpect(status().isNotFound());
        }
        mockMvc.perform(post("/api/v1/trips/" + trip + "/routes").content(BODY)).andExpect(status().isUnauthorized());
        verify(provider, never()).route(any(), any(), any());
    }

    @Test
    void aMemberRemovedWhileTheProviderIsAskedGetsNothing() throws Exception {
        activity("2027-05-02", null, "PLANNED", 0, 0.001);
        activity("2027-05-02", null, "PLANNED", 1, 0.002);
        meanwhile = () -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);

        String body = text(routes(member, trip, BODY).andExpect(status().isNotFound()));

        assertThat(body).doesNotContain("legs").doesNotContain("geometry");
    }

    @Test
    void anActivityMovedWhileTheProviderIsAskedGivesAConflictAndNothingIsModified() throws Exception {
        UUID first = activity("2027-05-02", null, "PLANNED", 0, 0.001);
        activity("2027-05-02", null, "PLANNED", 1, 0.002);
        meanwhile = () -> jdbc.update("UPDATE activities SET position = 5 WHERE id = ?", first);

        routes(owner, trip, BODY).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("itinerary_changed"));

        meanwhile = () -> { };
        routes(owner, trip, BODY).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT sum(version) FROM activities WHERE trip_id = ?", Integer.class, trip))
                .isZero();
    }

    @Test
    void placeSearchAndRoutingShareOneGate() throws Exception {
        activity("2027-05-02", null, "PLANNED", 0, 0.001);
        activity("2027-05-02", null, "PLANNED", 1, 0.002);
        List<GeoapifyGate.Slot> taken = new ArrayList<>();
        try {
            for (GeoapifyGate.Slot slot = gate.tryAcquire(0); slot != null; slot = gate.tryAcquire(0)) {
                taken.add(slot);
            }
            routes(owner, trip, BODY).andExpect(status().isOk())
                    .andExpect(jsonPath("$.legs[0].status").value("BUSY"));
            mockMvc.perform(post("/api/v1/trips/" + trip + "/places/search")
                            .with(jwt().jwt(j -> j.subject(owner.toString()))).content("{\"query\":\"Louvre\"}"))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.code").value("place_search_busy"));
        } finally {
            taken.forEach(GeoapifyGate.Slot::close);
        }
        verify(provider, never()).route(any(), any(), any());
    }

    @Test
    void badRequestsAndAnUnconfiguredProviderAreRefused() throws Exception {
        routes(owner, trip, "{\"date\":\"2027-05-02\",\"coordinates\":[[1,2]]}").andExpect(status().isBadRequest());
        routes(owner, trip, "{}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("date"));
        routes(owner, trip, " ".repeat(20_000)).andExpect(status().isBadRequest());
        routes(owner, trip, BODY).andExpect(status().isOk()).andExpect(jsonPath("$.legs").isEmpty());
        when(provider.available()).thenReturn(false);
        routes(owner, trip, BODY).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("routing_unavailable"));
    }
}
