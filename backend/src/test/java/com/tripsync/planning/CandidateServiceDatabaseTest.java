package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.tripsync.places.CandidateProvider;
import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.testsupport.TestDatabase;
import com.tripsync.trip.TripChanges;
import jakarta.persistence.EntityManagerFactory;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/**
 * Candidate retrieval against the migrated database and the real membership and itinerary reads, with the provider
 * replaced: the trip is read as the member, nothing of it is written, no event is published and no request leaves the
 * application. All data is synthetic.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=3",
        "spring.jpa.properties.hibernate.generate_statistics=true",
        "spring.config.import=" // do not load the repo-root .env
})
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class CandidateServiceDatabaseTest {

    private static final String CITY = "Cidade Sintética";

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;
    @MockitoBean
    CandidateProvider provider;
    @MockitoSpyBean
    TripChanges changes;
    @Autowired
    CandidateService service;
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
    void aTripWithAnActivityAlreadyThere() {
        owner = user();
        member = user();
        outsider = user();
        trip = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'Secrettrip', ?, 'PT', date '2027-05-01', "
                + "date '2027-05-04') RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner, CITY);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
        jdbc.update("INSERT INTO activities (id, trip_id, title, description, activity_date, status, position, "
                        + "created_by, latitude, longitude, location_source, place_id, location_name) VALUES (?, ?, "
                        + "'Visit', 'Secretdescription', date '2027-05-01', 'PLANNED', 0, ?, 38.7, -9.15, "
                        + "'GEOAPIFY', 'known-place', 'Castelo Existente')", UUID.randomUUID(), trip, owner);
        jdbc.update("INSERT INTO activities (id, trip_id, title, description, activity_date, status, position, "
                        + "created_by, location_name) VALUES (?, ?, 'Cancelled plan', 'x', date '2027-05-01', "
                        + "'CANCELLED', 1, ?, 'Torre Cancelada')", UUID.randomUUID(), trip, owner);

        when(provider.available()).thenReturn(true);
        when(provider.findDestination(anyString(), anyString(), any(Duration.class)))
                .thenReturn(List.of(new DestinationMatch(List.of(CITY), "pt", "city", 38.7, -9.15, .9)));
        when(provider.findPlaces(anyList(), anyDouble(), anyDouble(), anyInt(), anyInt(), any(Duration.class)))
                .thenAnswer(call -> new PlacesAnswer(List.of(
                        place("Castelo Existente", "known-place", 100),
                        place("Torre Cancelada", "cancelled-place", 150),
                        place("Museu Novo", "new-1", 300),
                        place("Jardim Novo", "new-2", 400)), 4));
        clearInvocations(changes);
    }

    private static FoundPlace place(String name, String id, double meters) {
        return CandidateTestData.place(name, id, meters, "tourism.sights");
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        users.forEach(id -> jdbc.update("DELETE FROM trips WHERE owner_id = ?", id));
        users.forEach(id -> jdbc.update("DELETE FROM users WHERE id = ?", id));
        users.clear();
    }

    private UUID user() {
        UUID id = UUID.randomUUID();
        users.add(id);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Secretname')", id,
                id + "@example.com");
        return id;
    }

    /** A fingerprint of every row that belongs to the trip, in every table that holds trip data. */
    private String fingerprint() {
        StringBuilder all = new StringBuilder();
        for (String table : jdbc.queryForList("SELECT table_name FROM information_schema.columns "
                + "WHERE table_schema = 'public' AND column_name = 'trip_id' ORDER BY table_name", String.class)) {
            all.append(table).append('=').append(jdbc.queryForObject("SELECT coalesce(md5(string_agg(t::text, ',' "
                    + "ORDER BY t::text)), '') FROM " + table + " t WHERE trip_id = ?", String.class, trip)).append(';');
        }
        all.append("trips=").append(jdbc.queryForObject(
                "SELECT md5(t::text) FROM trips t WHERE id = ?", String.class, trip));
        all.append(";total=").append(jdbc.queryForObject("SELECT count(*) FROM trips", Long.class));
        return all.toString();
    }

    @Test
    void aMemberGetsCandidatesWithoutAnythingBeingWrittenOrAnnounced() {
        String before = fingerprint();
        var statistics = entities.unwrap(SessionFactory.class).getStatistics();
        statistics.clear();

        CandidateSet set = service.retrieve(member, trip, Set.of(Interest.LANDMARKS), 1);

        // What the trip already has, cancelled or not, is read as it is: the cancelled one may be suggested again.
        assertThat(set.candidates()).extracting(Candidate::name).containsExactlyInAnyOrder("Torre Cancelada",
                "Museu Novo", "Jardim Novo");
        assertThat(fingerprint()).isEqualTo(before);
        assertThat(statistics.getEntityInsertCount()).isZero();
        assertThat(statistics.getEntityUpdateCount()).isZero();
        assertThat(statistics.getEntityDeleteCount()).isZero();
        assertThat(statistics.getCollectionUpdateCount()).isZero();
        // No event, so no SSE message to any client of the trip.
        verify(changes, never()).changed(any(), any(com.tripsync.trip.TripArea[].class));
        verify(changes, never()).memberRemoved(any(), any());
        verify(changes, never()).tripDeleted(any());
        // The destination reached the provider as the trip has it, and nothing else.
        verify(provider).findDestination(org.mockito.ArgumentMatchers.eq(CITY), org.mockito.ArgumentMatchers.eq("PT"), any(Duration.class));
    }

    @Test
    void aStrangerIsRefusedByTheUsualNotFoundBeforeAnyCreditOrRequest() {
        String before = fingerprint();
        long spent = service.credits().spent();

        assertThatThrownBy(() -> service.retrieve(outsider, trip, Set.of(Interest.LANDMARKS), 1))
                .isInstanceOf(org.springframework.web.ErrorResponseException.class)
                .satisfies(e -> assertThat(((org.springframework.web.ErrorResponseException) e).getStatusCode()
                        .value()).isEqualTo(404));
        assertThatThrownBy(() -> service.retrieve(member, UUID.randomUUID(), Set.of(Interest.LANDMARKS), 1))
                .isInstanceOf(org.springframework.web.ErrorResponseException.class);

        assertThat(fingerprint()).isEqualTo(before);
        verify(provider, never()).findDestination(any(), any(), any());
        verify(provider, never()).findPlaces(any(), anyDouble(), anyDouble(), anyInt(), anyInt(), any());
        assertThat(service.credits().spent()).isEqualTo(spent);
        verify(changes, never()).changed(any(), any(com.tripsync.trip.TripArea[].class));
    }

    @Test
    void aMemberWhoLeftIsRefusedAtOnce() {
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);
        long spent = service.credits().spent();

        assertThatThrownBy(() -> service.retrieve(member, trip, Set.of(Interest.LANDMARKS), 1))
                .isInstanceOf(org.springframework.web.ErrorResponseException.class);
        assertThat(service.credits().spent()).isEqualTo(spent);
    }
}
