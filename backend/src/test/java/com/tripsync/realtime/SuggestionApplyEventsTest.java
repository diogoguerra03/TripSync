package com.tripsync.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.places.CandidateProvider;
import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.testsupport.TestDatabase;
import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import java.time.Duration;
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
import tools.jackson.databind.json.JsonMapper;

/** What reaches the live streams when suggestions are applied: one itinerary change, after the commit. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.routing.api-key=",
        "tripsync.ai.api-key=",
        "tripsync.candidates.enabled=true",
        "tripsync.candidates.api-key=dummy-candidates-key",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=4",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class SuggestionApplyEventsTest {

    private static final JsonMapper JSON = new JsonMapper();

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;
    @MockitoBean
    CandidateProvider provider;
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

    @BeforeEach
    void aTripAndPlaces() {
        String city = "Cidade " + UUID.randomUUID().toString().substring(0, 8);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", owner, owner + "@example.com");
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', ?, 'PT', date '2027-05-01', date '2027-05-04') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner, city);
        when(provider.available()).thenReturn(true);
        when(provider.findDestination(any(), any(), any()))
                .thenReturn(List.of(new DestinationMatch(List.of(city), "pt", "city", 38.7, -9.14, .9)));
        when(provider.findPlaces(anyList(), anyDouble(), anyDouble(), anyInt(), anyInt(), any(Duration.class)))
                .thenAnswer(call -> {
                    List<FoundPlace> found = new ArrayList<>();
                    for (int i = 0; i < 6; i++) {
                        found.add(new FoundPlace("Lugar " + i, 38.7 + i * 0.004, -9.14, "place-" + i, "credit",
                                call.<List<String>>getArgument(0)));
                    }
                    return new PlacesAnswer(found, found.size());
                });
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        jdbc.update("DELETE FROM trips WHERE owner_id = ?", owner);
        jdbc.update("DELETE FROM users WHERE id = ?", owner);
    }

    private String call(String route, String body) throws Exception {
        var response = mockMvc.perform(post("/api/v1/trips/" + trip + "/" + route)
                .contentType(MediaType.APPLICATION_JSON).content(body)
                .with(jwt().jwt(j -> j.subject(owner.toString()).claim("email", owner + "@example.com"))))
                .andReturn().getResponse();
        return response.getStatus() + " " + response.getContentAsString();
    }

    /** A request applying three suggestions of a new proposal. */
    private String application() throws Exception {
        String generated = call("itinerary-suggestions",
                "{\"dates\":[\"2027-05-02\"],\"pace\":\"balanced\",\"interests\":[\"food\"]}");
        assertThat(generated).startsWith("200");
        String token = JSON.readTree(generated.substring(4)).path("proposal").path("token").asString();
        return "{\"proposalToken\":\"" + token + "\",\"suggestionIds\":[\"s1\",\"s2\",\"s3\"],"
                + "\"idempotencyKey\":\"" + UUID.randomUUID() + "\"}";
    }

    /** As another connection sees it, so only what is committed. */
    private int committed() {
        return CompletableFuture.supplyAsync(() -> jdbc.queryForObject(
                "SELECT count(*) FROM activities WHERE trip_id = ?", Integer.class, trip))
                .orTimeout(20, TimeUnit.SECONDS).join();
    }

    @Test
    void exactlyOneItineraryChangeIsDeliveredAfterTheCommitAndNoneForAReplayOrARefusal() throws Exception {
        String body = application();
        List<Integer> seenAtDelivery = new ArrayList<>();
        doAnswer(invocation -> {
            seenAtDelivery.add(committed());
            return invocation.callRealMethod();
        }).when(hub).changed(any(), any());
        clearInvocations(hub);

        assertThat(call("itinerary-suggestion-applications", body)).startsWith("200");
        assertThat(call("itinerary-suggestion-applications", body)).startsWith("200");
        assertThat(call("itinerary-suggestion-applications", body.replace("\"s3\"", "\"s4\""))).startsWith("409");

        verify(hub, times(1)).changed(trip, EnumSet.of(TripArea.ITINERARY));
        verify(hub, times(1)).changed(any(), any());
        assertThat(seenAtDelivery).containsExactly(3);
    }

    @Test
    void nothingIsDeliveredForARolledBackApplication() throws Exception {
        String body = application();
        clearInvocations(hub);

        doAnswer(invocation -> {
            invocation.callRealMethod();
            throw new IllegalStateException("fails before the commit");
        }).when(changes).changed(any(), any(TripArea[].class));
        assertThat(call("itinerary-suggestion-applications", body)).startsWith("500");

        verify(hub, never()).changed(any(), any());
        assertThat(committed()).isZero();
    }
}
