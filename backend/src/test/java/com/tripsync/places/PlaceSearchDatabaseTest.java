package com.tripsync.places;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.TestDatabase;
import com.zaxxer.hikari.HikariDataSource;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Who may search, against real PostgreSQL memberships, and what is held while the provider is asked. The provider is
 * a mock; the per-second limit is wide (the limits have their own tests).
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.places.global-per-second=100",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
class PlaceSearchDatabaseTest {

    private static final String BODY = "{\"query\":\"Louvre\"}";

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @MockitoBean
    PlaceProvider provider;

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    DataSource dataSource;

    private final UUID owner = UUID.randomUUID();
    private final UUID member = UUID.randomUUID();
    private final UUID outsider = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();
    /** "transaction active / pooled connections in use" at each provider call. */
    private final List<String> held = new ArrayList<>();

    @BeforeEach
    void tripWithAnOwnerAndAMember() throws SQLException {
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
        when(provider.search(any(), any(), any())).thenAnswer(call -> {
            held.add(TransactionSynchronizationManager.isActualTransactionActive() + "/"
                    + pool.getHikariPoolMXBean().getActiveConnections());
            return List.of();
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

    private ResultActions search(UUID user, UUID inTrip) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + inTrip + "/places/search")
                .with(jwt().jwt(j -> j.subject(user.toString()))).content(BODY));
    }

    private static String body(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8)
                .replaceAll("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", "<id>");
    }

    @Test
    void ownerAndMemberSearchAlikeWithTheDestinationBiasAndNothingHeld() throws Exception {
        search(owner, trip).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        search(member, trip).andExpect(status().isOk());

        verify(provider, org.mockito.Mockito.times(2)).search("Louvre", "en", "fr");
        assertThat(held).containsExactly("false/0", "false/0");
    }

    @Test
    void outsidersRemovedMembersAndUnknownTripsGetTheSame404AndReachNoProvider() throws Exception {
        mockMvc.perform(delete("/api/v1/trips/" + trip + "/members/" + member)
                .with(jwt().jwt(j -> j.subject(owner.toString())))).andExpect(status().isNoContent());

        String unknown = body(search(owner, UUID.randomUUID()).andExpect(status().isNotFound()));
        for (UUID stranger : new UUID[] {outsider, member}) {
            assertThat(body(search(stranger, trip).andExpect(status().isNotFound()))).isEqualTo(unknown);
        }

        verify(provider, never()).search(any(), any(), any());
    }

    @Test
    void whatASearchReturnsIsSavedByAnActivityExactlyAsItIs() throws Exception {
        List<PlaceSuggestion> found = new ArrayList<>(GeoapifyResults.parse(PlaceSearchTestSupport.fixture()));
        PlaceSuggestion first = found.get(0);
        found.add(new PlaceSuggestion("No id", null, null, null, null, null, new com.tripsync.itinerary.Place(1, 2,
                first.place().source(), null, "A source")));
        when(provider.search(any(), any(), any())).thenReturn(found);
        var json = new tools.jackson.databind.json.JsonMapper();
        var items = json.readTree(search(owner, trip).andExpect(status().isOk()).andReturn().getResponse()
                .getContentAsString(StandardCharsets.UTF_8)).get("items");
        assertThat(items.size()).isEqualTo(3);

        for (var item : items) {
            var activity = json.createObjectNode().put("title", "Visit");
            activity.set("locationName", item.get("name"));
            activity.set("address", item.get("address"));
            activity.set("place", item.get("place"));
            var saved = json.readTree(mockMvc.perform(post("/api/v1/trips/" + trip + "/activities")
                            .with(jwt().jwt(j -> j.subject(owner.toString()).claim("email", owner + "@example.com")))
                            .content(json.writeValueAsString(activity)))
                    .andExpect(status().isCreated()).andReturn().getResponse()
                    .getContentAsString(StandardCharsets.UTF_8));

            assertThat(saved.get("place")).isEqualTo(item.get("place"));
            assertThat(saved.get("locationName")).isEqualTo(item.get("name"));
            assertThat(saved.get("address")).isEqualTo(item.get("address"));
        }
    }

    @Test
    void manualActivitiesWorkWhileSearchIsUnavailable() throws Exception {
        when(provider.available()).thenReturn(false);

        search(owner, trip).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("place_search_unavailable"));
        mockMvc.perform(post("/api/v1/trips/" + trip + "/activities")
                        .with(jwt().jwt(j -> j.subject(owner.toString()).claim("email", owner + "@example.com")))
                        .content("{\"title\":\"Walk\",\"locationName\":\"Typed by hand\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.locationName").value("Typed by hand"));
    }
}
