package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.TestDatabase;
import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.json.JsonMapper;

/**
 * Real PostgreSQL: Flyway V1+V2, Hibernate ddl-auto=validate, the repository, and the endpoints end to end
 * through MockMvc with fake JWTs. Database source and guard: see {@link TestDatabase}. Skipped when no
 * database is available (failed with TRIPSYNC_TEST_DB_REQUIRED=true). Never drops or truncates: every test
 * uses random ids and deletes only the trips and users it created (trips first: FK).
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
class TripPersistenceTest {

    private static final JsonMapper JSON = new JsonMapper();

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @Autowired
    MockMvc mockMvc;

    @Autowired
    TripRepository repo;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    Flyway flyway;

    private final List<UUID> users = new ArrayList<>();

    /** A fresh user id; the row itself is created by the test (insertUser) or by the first POST. */
    private UUID newUser() {
        UUID id = UUID.randomUUID();
        users.add(id);
        return id;
    }

    private UUID insertUser() {
        UUID id = newUser();
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Test')", id, id + "@example.com");
        return id;
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        for (UUID id : users) {
            jdbc.update("DELETE FROM trips WHERE owner_id = ?", id);
            jdbc.update("DELETE FROM users WHERE id = ?", id);
        }
        users.clear();
    }

    private static RequestPostProcessor token(UUID sub) {
        return jwt().jwt(j -> j.subject(sub.toString()).claim("email", sub + "@example.com"));
    }

    private int tripCount(UUID owner) {
        return jdbc.queryForObject("SELECT count(*) FROM trips WHERE owner_id = ?", Integer.class, owner);
    }

    private int userCount(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, id);
    }

    private static Map<String, Object> body() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("name", "Roma 2027");
        body.put("destinationCity", "Rome");
        body.put("destinationCountry", "it");
        body.put("startDate", "2027-04-10");
        body.put("endDate", "2027-04-17");
        return body;
    }

    private ResultActions postTrip(UUID user, Map<String, Object> body) throws Exception {
        return mockMvc.perform(post("/api/v1/trips").with(token(user)).contentType(MediaType.APPLICATION_JSON)
                .content(JSON.writeValueAsString(body)));
    }

    private UUID createViaApi(UUID user, Map<String, Object> body) throws Exception {
        String response = postTrip(user, body).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return UUID.fromString(JSON.readTree(response).get("id").asString());
    }

    private void sqlTrip(UUID id, UUID owner, String start, String end) {
        jdbc.update("INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, end_date) "
                + "VALUES (?, ?, 'T', 'C', 'PT', ?::date, ?::date)", id, owner, start, end);
    }

    // ---- migration / schema

    @Test
    void migrationV2AppliedAndHibernateValidatedTheSchema() {
        Integer applied = jdbc.queryForObject(
                "SELECT count(*) FROM flyway_schema_history WHERE version = '2' AND success", Integer.class);
        assertThat(applied).isEqualTo(1);
        assertThat(flyway.info().current().getVersion().getVersion()).isGreaterThanOrEqualTo("2");
        // Context start-up ran Hibernate's schema validation against the migrated tables (ddl-auto=validate).
        assertThat(repo.findByIdAndOwnerId(UUID.randomUUID(), UUID.randomUUID())).isEmpty();
    }

    @Test
    void tripsTableHasExpectedColumnsTypesAndDefaults() {
        List<Map<String, Object>> columns = jdbc.queryForList("""
                SELECT column_name, data_type, character_maximum_length, is_nullable
                FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'trips'
                ORDER BY ordinal_position
                """);
        assertThat(columns).extracting(c -> c.get("column_name")).containsExactly(
                "id", "owner_id", "name", "destination_city", "destination_country", "start_date", "end_date",
                "description", "created_at", "updated_at");
        assertThat(columns).extracting(c -> c.get("data_type")).containsExactly(
                "uuid", "uuid", "character varying", "character varying", "character varying", "date", "date",
                "character varying", "timestamp with time zone", "timestamp with time zone");
        assertThat(columns).extracting(c -> c.get("character_maximum_length"))
                .containsExactly(null, null, 100, 100, 2, null, null, 2000, null, null);
        assertThat(columns).extracting(c -> c.get("is_nullable"))
                .containsExactly("NO", "NO", "NO", "NO", "NO", "NO", "NO", "YES", "NO", "NO");
        Integer index = jdbc.queryForObject("SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() "
                + "AND tablename = 'trips' AND indexname = 'trips_owner_start_idx'", Integer.class);
        assertThat(index).isEqualTo(1);
    }

    // ---- constraints

    private void rawInsert(UUID owner, String name, String city, String country, String start, String end,
            String description) {
        jdbc.update("INSERT INTO trips (owner_id, name, destination_city, destination_country, start_date, end_date, "
                + "description) VALUES (?, ?, ?, ?, ?::date, ?::date, ?)",
                owner, name, city, country, start, end, description);
    }

    @Test
    void checkConstraintsRejectBadRows() {
        UUID owner = insertUser();
        rawInsert(owner, "ok", "ok", "PT", "2027-01-01", "2027-01-01", null); // baseline is accepted

        assertThatThrownBy(() -> rawInsert(owner, "n", "c", "PT", "2027-01-02", "2027-01-01", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("trips_dates_ordered");
        for (String country : new String[] {"pt", "P", "", "P1", "p-", "1A", " P", "ÇÇ"}) {
            assertThatThrownBy(() -> rawInsert(owner, "n", "c", country, "2027-01-01", "2027-01-01", null))
                    .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("trips_country_iso2");
        }
        assertThatThrownBy(() -> rawInsert(owner, "n", "c", "PRT", "2027-01-01", "2027-01-01", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("too long");
        assertThatThrownBy(() -> rawInsert(owner, "  ", "c", "PT", "2027-01-01", "2027-01-01", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("trips_text_not_blank");
        assertThatThrownBy(() -> rawInsert(owner, "n", "", "PT", "2027-01-01", "2027-01-01", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("trips_text_not_blank");
        assertThatThrownBy(() -> rawInsert(owner, "n", "c", "PT", "2027-01-01", "2027-01-01", "   "))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("trips_text_not_blank");
        assertThat(tripCount(owner)).isEqualTo(1);
    }

    @Test
    void notNullAndForeignKeyAreEnforced() {
        UUID owner = insertUser();
        assertThatThrownBy(() -> rawInsert(UUID.randomUUID(), "n", "c", "PT", "2027-01-01", "2027-01-02", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("trips_owner_id_fkey");
        assertThatThrownBy(() -> rawInsert(null, "n", "c", "PT", "2027-01-01", "2027-01-02", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("owner_id");
        assertThatThrownBy(() -> rawInsert(owner, null, "c", "PT", "2027-01-01", "2027-01-02", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("\"name\"");
        assertThatThrownBy(() -> rawInsert(owner, "n", null, "PT", "2027-01-01", "2027-01-02", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("destination_city");
        assertThatThrownBy(() -> rawInsert(owner, "n", "c", null, "2027-01-01", "2027-01-02", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("destination_country");
        assertThatThrownBy(() -> rawInsert(owner, "n", "c", "PT", null, "2027-01-02", null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("start_date");
        assertThatThrownBy(() -> rawInsert(owner, "n", "c", "PT", "2027-01-01", null, null))
                .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("end_date");
        assertThat(tripCount(owner)).isZero();
    }

    @Test
    void aUserWithTripsCannotBeDeleted() {
        UUID owner = insertUser();
        rawInsert(owner, "n", "c", "PT", "2027-01-01", "2027-01-02", null);
        assertThatThrownBy(() -> jdbc.update("DELETE FROM users WHERE id = ?", owner))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    // ---- repository

    @Test
    void insertPopulatesTimestampsFromTheDatabaseAndDatesRoundTrip() {
        UUID owner = insertUser();
        Instant before = Instant.now().minusSeconds(60);

        Trip saved = repo.save(new Trip(owner, "Leap", "Feb", "PT", LocalDate.of(2028, 2, 29), LocalDate.of(2028, 3, 1), null));

        assertThat(saved.getId()).isNotNull();
        assertThat(saved.getCreatedAt()).isNotNull().isAfter(before).isBeforeOrEqualTo(Instant.now().plusSeconds(60));
        assertThat(saved.getUpdatedAt()).isNotNull().isEqualTo(saved.getCreatedAt());

        Trip loaded = repo.findByIdAndOwnerId(saved.getId(), owner).orElseThrow();
        assertThat(loaded.getStartDate()).isEqualTo(LocalDate.of(2028, 2, 29));
        assertThat(loaded.getEndDate()).isEqualTo(LocalDate.of(2028, 3, 1));
        assertThat(loaded.getDescription()).isNull();
        assertThat(loaded.getCreatedAt()).isEqualTo(saved.getCreatedAt());
        assertThat(jdbc.queryForObject("SELECT start_date FROM trips WHERE id = ?", Date.class, saved.getId()).toString())
                .isEqualTo("2028-02-29");
    }

    @Test
    void unicodeAtTheLimitsFitsTheColumns() {
        UUID owner = insertUser();
        String name = "😀".repeat(100);
        String description = "😀".repeat(2000);
        Trip saved = repo.save(new Trip(owner, name, name, "PT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 1), description));
        Trip loaded = repo.findByIdAndOwnerId(saved.getId(), owner).orElseThrow();
        assertThat(loaded.getName()).isEqualTo(name);
        assertThat(loaded.getDescription()).isEqualTo(description);
    }

    @Test
    void findByIdAndOwnerIdNeverReturnsSomeoneElsesTrip() {
        UUID a = insertUser();
        UUID b = insertUser();
        Trip trip = repo.save(new Trip(a, "A", "B", "PT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 2), null));

        assertThat(repo.findByIdAndOwnerId(trip.getId(), a)).isPresent();
        assertThat(repo.findByIdAndOwnerId(trip.getId(), b)).isEmpty();
        assertThat(repo.findByIdAndOwnerId(UUID.randomUUID(), a)).isEmpty();
    }

    @Test
    void listIsOrderedByStartDateThenIdAndOnlyContainsTheOwnersTrips() {
        UUID a = insertUser();
        UUID b = insertUser();
        UUID late = UUID.fromString("10000000-0000-0000-0000-000000000001");
        UUID tieHigh = UUID.fromString("30000000-0000-0000-0000-000000000003");
        UUID tieLow = UUID.fromString("20000000-0000-0000-0000-000000000002");
        UUID early = UUID.fromString("40000000-0000-0000-0000-000000000004");
        // Fixed ids could collide with a previous aborted run: clear them first (they only ever belong to this test).
        for (UUID id : List.of(late, tieHigh, tieLow, early)) {
            jdbc.update("DELETE FROM trips WHERE id = ?", id);
        }
        sqlTrip(late, a, "2027-09-01", "2027-09-02");
        sqlTrip(tieHigh, a, "2027-05-01", "2027-05-02");
        sqlTrip(tieLow, a, "2027-05-01", "2027-05-03");
        sqlTrip(early, a, "2027-01-01", "2027-01-02");
        repo.save(new Trip(b, "B's", "B", "PT", LocalDate.of(2027, 2, 1), LocalDate.of(2027, 2, 2), null));

        List<UUID> ids = repo.findTop200ByOwnerIdOrderByStartDateAscIdAsc(a).stream().map(Trip::getId).toList();

        assertThat(ids).containsExactly(early, tieLow, tieHigh, late);
        assertThat(repo.findTop200ByOwnerIdOrderByStartDateAscIdAsc(b)).hasSize(1);
    }

    @Test
    void listIsCappedAt200AndKeepsTheEarliestTrips() {
        UUID owner = insertUser();
        jdbc.update("INSERT INTO trips (owner_id, name, destination_city, destination_country, start_date, end_date) "
                + "SELECT ?, 'T' || g, 'C', 'PT', date '2027-01-01' + g, date '2027-01-01' + g "
                + "FROM generate_series(1, 201) g", owner);
        assertThat(tripCount(owner)).isEqualTo(201);

        List<Trip> trips = repo.findTop200ByOwnerIdOrderByStartDateAscIdAsc(owner);

        assertThat(trips).hasSize(TripRepository.LIST_LIMIT).hasSize(200);
        assertThat(trips.get(0).getStartDate()).isEqualTo(LocalDate.of(2027, 1, 2));
        assertThat(trips.get(199).getStartDate()).isEqualTo(LocalDate.of(2027, 1, 1).plusDays(200));
    }

    // ---- endpoints end to end

    @Test
    void postThenGetThenListEndToEnd() throws Exception {
        UUID me = newUser();
        Map<String, Object> request = body();
        request.put("description", "  Notes\r\nline 2 ");

        String created = postTrip(me, request)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.ownerId").value(me.toString()))
                .andExpect(jsonPath("$.destinationCountry").value("IT"))
                .andExpect(jsonPath("$.description").value("Notes\nline 2"))
                .andExpect(jsonPath("$.startDate").value("2027-04-10"))
                .andExpect(jsonPath("$.endDate").value("2027-04-17"))
                .andExpect(jsonPath("$.createdAt").isString())
                .andExpect(jsonPath("$.updatedAt").isString())
                .andReturn().getResponse().getContentAsString();
        String id = JSON.readTree(created).get("id").asString();

        mockMvc.perform(get("/api/v1/trips/" + id).with(token(me)))
                .andExpect(status().isOk())
                .andExpect(content().json(created, JsonCompareMode.STRICT));
        mockMvc.perform(get("/api/v1/trips").with(token(me)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(id));
    }

    @Test
    void locationHeaderPointsAtTheCreatedTrip() throws Exception {
        UUID me = newUser();
        var result = postTrip(me, body()).andExpect(status().isCreated()).andReturn().getResponse();
        String created = result.getContentAsString();
        String id = JSON.readTree(created).get("id").asString();

        assertThat(result.getHeader("Location")).isEqualTo("/api/v1/trips/" + id);
        mockMvc.perform(get(result.getHeader("Location")).with(token(me)))
                .andExpect(status().isOk())
                .andExpect(content().json(created, JsonCompareMode.STRICT));
    }

    @Test
    void kosovoIsStoredAsXkAndPassesTheDatabaseCheck() throws Exception {
        UUID me = newUser();
        Map<String, Object> request = body();
        request.put("destinationCountry", "xk");

        postTrip(me, request).andExpect(status().isCreated()).andExpect(jsonPath("$.destinationCountry").value("XK"));

        assertThat(jdbc.queryForObject("SELECT destination_country FROM trips WHERE owner_id = ?", String.class, me))
                .isEqualTo("XK");
    }

    @Test
    void tokenWithAValidSubjectButNoEmailIs401AndCreatesNeitherUserNorTrip() throws Exception {
        UUID me = newUser();
        mockMvc.perform(post("/api/v1/trips")
                        .with(jwt().jwt(j -> j.subject(me.toString())))
                        .contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(body())))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));

        assertThat(userCount(me)).isZero();
        assertThat(tripCount(me)).isZero();
    }

    @Test
    void postWithoutAnyPriorMeProvisionsTheUser() throws Exception {
        UUID me = newUser();
        assertThat(userCount(me)).isZero();

        postTrip(me, body()).andExpect(status().isCreated());

        assertThat(userCount(me)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT email FROM users WHERE id = ?", String.class, me)).isEqualTo(me + "@example.com");
        assertThat(tripCount(me)).isEqualTo(1);
    }

    @Test
    void postByAnExistingUserDoesNotDuplicateOrOverwriteTheUser() throws Exception {
        UUID me = insertUser();
        jdbc.update("UPDATE users SET display_name = 'Custom' WHERE id = ?", me);

        postTrip(me, body()).andExpect(status().isCreated());
        postTrip(me, body()).andExpect(status().isCreated());

        assertThat(userCount(me)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT display_name FROM users WHERE id = ?", String.class, me)).isEqualTo("Custom");
        assertThat(tripCount(me)).isEqualTo(2);
    }

    @Test
    void ownerInTheBodyIsIgnoredEvenForAnExistingOtherUser() throws Exception {
        UUID me = newUser();
        UUID victim = insertUser();
        Map<String, Object> request = body();
        request.put("ownerId", victim.toString());

        postTrip(me, request).andExpect(status().isCreated()).andExpect(jsonPath("$.ownerId").value(me.toString()));

        assertThat(tripCount(victim)).isZero();
        assertThat(tripCount(me)).isEqualTo(1);
    }

    @Test
    void anotherUserGets404ForMyTripIdenticalToAMissingOneAndDoesNotSeeItInTheList() throws Exception {
        UUID me = newUser();
        UUID other = newUser();
        UUID tripId = createViaApi(me, body());
        createViaApi(other, body()); // the other user has a trip of their own, so provisioning exists

        String notOwned = mockMvc.perform(get("/api/v1/trips/" + tripId).with(token(other)))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andReturn().getResponse().getContentAsString();
        String missing = mockMvc.perform(get("/api/v1/trips/" + UUID.randomUUID()).with(token(other)))
                .andExpect(status().isNotFound())
                .andReturn().getResponse().getContentAsString();
        assertThat(notOwned).isEqualTo(missing);

        mockMvc.perform(get("/api/v1/trips").with(token(other)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(org.hamcrest.Matchers.not(tripId.toString())))
                .andExpect(jsonPath("$.items[0].ownerId").value(other.toString()));
        mockMvc.perform(get("/api/v1/trips/" + tripId).with(token(me))).andExpect(status().isOk());
    }

    @Test
    void aUserThatNeverCreatedAnythingSeesAnEmptyList() throws Exception {
        UUID nobody = newUser();
        mockMvc.perform(get("/api/v1/trips").with(token(nobody)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));
        assertThat(userCount(nobody)).isZero(); // reading provisions nothing
    }

    @Test
    void listEndpointReturnsOnlyTheCallersTripsOrderedAndCapped() throws Exception {
        UUID me = insertUser();
        UUID other = insertUser();
        jdbc.update("INSERT INTO trips (owner_id, name, destination_city, destination_country, start_date, end_date) "
                + "SELECT ?, 'T' || g, 'C', 'PT', date '2027-01-01' + g, date '2027-01-01' + g "
                + "FROM generate_series(1, 201) g", me);
        createViaApi(other, body());

        mockMvc.perform(get("/api/v1/trips").with(token(me)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(200))
                .andExpect(jsonPath("$.items[0].startDate").value("2027-01-02"))
                .andExpect(jsonPath("$.items[199].startDate").value("2027-07-20"))
                .andExpect(jsonPath("$.items[?(@.ownerId=='" + other + "')]").isEmpty());
    }

    @Test
    void invalidRequestWritesNothingAndProvisionsNobody() throws Exception {
        UUID me = newUser();
        Map<String, Object> request = body();
        request.put("endDate", "2027-04-01");

        postTrip(me, request).andExpect(status().isBadRequest()).andExpect(jsonPath("$.errors[0].field").value("endDate"));

        assertThat(tripCount(me)).isZero();
        assertThat(userCount(me)).isZero();
    }

    @Test
    void concurrentFirstPostsByOneNewUserYieldOneUserRowAndNoErrors() throws Exception {
        int threads = 8;
        UUID me = newUser();
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    assertTrue(go.await(30, TimeUnit.SECONDS), "start signal timed out");
                    return postTrip(me, body()).andReturn().getResponse().getStatus();
                }));
            }
            assertTrue(ready.await(30, TimeUnit.SECONDS), "worker threads did not all start within 30s");
            go.countDown();
            for (Future<Integer> f : futures) {
                assertThat(f.get(60, TimeUnit.SECONDS)).isEqualTo(201); // any exception or timeout fails the test
            }
        } finally {
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).as("executor terminated").isTrue();
        }
        assertThat(userCount(me)).isEqualTo(1);
        assertThat(tripCount(me)).isEqualTo(threads);
    }
}
