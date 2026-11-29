package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.Date;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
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
import org.springframework.data.domain.Limit;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.json.JsonMapper;

/**
 * Real PostgreSQL: Flyway V1+V2+V3, Hibernate ddl-auto=validate, the repository, and the endpoints end to end
 * through MockMvc with fake JWTs. Database source and guard: see {@link TestDatabase}. Skipped when no
 * database is available (failed with TRIPSYNC_TEST_DB_REQUIRED=true). Never drops or truncates: every test
 * uses random ids and deletes only the memberships, trips and users it created (members before trips before
 * users: FK). Every trip inserted by raw SQL gets its OWNER membership in the same statement, as the database
 * requires (V3).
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

    @Autowired
    TripMemberRepository members;

    @Autowired
    TransactionTemplate tx;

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
            jdbc.update("DELETE FROM trip_members WHERE user_id = ? AND role = 'MEMBER'", id);
            jdbc.update("DELETE FROM trips WHERE owner_id = ?", id); // its member rows go by cascade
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

    /** Trip + its OWNER membership in ONE statement (the database refuses a trip without its owner row). */
    private void sqlTrip(UUID id, UUID owner, String start, String end) {
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'C', 'PT', ?::date, ?::date) RETURNING id, owner_id) "
                + "INSERT INTO trip_members (trip_id, user_id, role) SELECT id, owner_id, 'OWNER' FROM t",
                id, owner, start, end);
    }

    /** 201 trips with owner memberships, one statement. */
    private void sql201Trips(UUID owner) {
        jdbc.update("WITH t AS (INSERT INTO trips (owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) SELECT ?, 'T' || g, 'C', 'PT', date '2027-01-01' + g, date '2027-01-01' + g "
                + "FROM generate_series(1, 201) g RETURNING id, owner_id) "
                + "INSERT INTO trip_members (trip_id, user_id, role) SELECT id, owner_id, 'OWNER' FROM t", owner);
    }

    /** Saves through the repository like TripService.create: trip + OWNER membership in one transaction. */
    private Trip saveWithOwner(Trip trip) {
        return tx.execute(status -> {
            Trip saved = repo.save(trip);
            members.insertOwner(saved.getId(), saved.getOwnerId());
            return saved;
        });
    }

    // ---- migration / schema

    @Test
    void migrationsV2AndV3AppliedAndHibernateValidatedTheSchema() {
        for (String version : new String[] {"2", "3"}) {
            Integer applied = jdbc.queryForObject(
                    "SELECT count(*) FROM flyway_schema_history WHERE version = ? AND success", Integer.class, version);
            assertThat(applied).as("migration V" + version).isEqualTo(1);
        }
        assertThat(Integer.parseInt(flyway.info().current().getVersion().getVersion())).isGreaterThanOrEqualTo(3);
        // Context start-up ran Hibernate's schema validation against the migrated tables (ddl-auto=validate),
        // including trip_members, with the extra (unmapped) generated trips.owner_role column present.
        assertThat(repo.findAccessible(UUID.randomUUID(), UUID.randomUUID())).isEmpty();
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
                "description", "created_at", "updated_at", "owner_role", "cover_provider", "cover_photo_id",
                "cover_image_url", "cover_photographer_name", "cover_photographer_url", "cover_photo_url",
                "cover_alt_text", "currency", "budget_minor");
        assertThat(columns).extracting(c -> c.get("data_type")).containsExactly(
                "uuid", "uuid", "character varying", "character varying", "character varying", "date", "date",
                "character varying", "timestamp with time zone", "timestamp with time zone", "character varying",
                "character varying", "character varying", "character varying", "character varying", "character varying",
                "character varying", "character varying", "character varying", "bigint");
        assertThat(columns).extracting(c -> c.get("character_maximum_length"))
                .containsExactly(null, null, 100, 100, 2, null, null, 2000, null, null, 10, 20, 64, 1000, 200, 500, 500, 300, 3, null);
        assertThat(columns).extracting(c -> c.get("is_nullable"))
                .containsExactly("NO", "NO", "NO", "NO", "NO", "NO", "NO", "YES", "NO", "NO", "YES", "YES", "YES", "YES",
                        "YES", "YES", "YES", "YES", "NO", "YES");
        Integer index = jdbc.queryForObject("SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() "
                + "AND tablename = 'trips' AND indexname = 'trips_owner_start_idx'", Integer.class);
        assertThat(index).isEqualTo(1);
    }

    // ---- constraints

    /** Trip + OWNER membership in one statement. */
    private void rawInsert(UUID owner, String name, String city, String country, String start, String end,
            String description) {
        jdbc.update("WITH t AS (INSERT INTO trips (owner_id, name, destination_city, destination_country, "
                + "start_date, end_date, description) VALUES (?, ?, ?, ?, ?::date, ?::date, ?) "
                + "RETURNING id, owner_id) "
                + "INSERT INTO trip_members (trip_id, user_id, role) SELECT id, owner_id, 'OWNER' FROM t",
                owner, name, city, country, start, end, description);
    }

    /** Only the trips row (for tests of the trips constraints themselves). */
    private void rawInsertTripOnly(UUID owner, String name, String city, String country, String start, String end,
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
        assertThatThrownBy(() -> rawInsertTripOnly(UUID.randomUUID(), "n", "c", "PT", "2027-01-01", "2027-01-02", null))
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

        Trip saved = saveWithOwner(new Trip(owner, "Leap", "Feb", "PT", LocalDate.of(2028, 2, 29), LocalDate.of(2028, 3, 1), null));

        assertThat(saved.getId()).isNotNull();
        assertThat(saved.getCreatedAt()).isNotNull().isAfter(before).isBeforeOrEqualTo(Instant.now().plusSeconds(60));
        assertThat(saved.getUpdatedAt()).isNotNull().isEqualTo(saved.getCreatedAt());

        TripView view = repo.findAccessible(saved.getId(), owner).orElseThrow();
        assertThat(view.role()).isEqualTo(TripRole.OWNER);
        assertThat(view.memberCount()).isEqualTo(1);
        Trip loaded = view.trip();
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
        Trip saved = saveWithOwner(new Trip(owner, name, name, "PT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 1), description));
        Trip loaded = repo.findAccessible(saved.getId(), owner).orElseThrow().trip();
        assertThat(loaded.getName()).isEqualTo(name);
        assertThat(loaded.getDescription()).isEqualTo(description);
    }

    @Test
    void findAccessibleNeverReturnsATripTheCallerIsNotAMemberOf() {
        UUID a = insertUser();
        UUID b = insertUser();
        Trip trip = saveWithOwner(new Trip(a, "A", "B", "PT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 2), null));

        assertThat(repo.findAccessible(trip.getId(), a)).isPresent();
        assertThat(repo.findAccessible(trip.getId(), b)).isEmpty();
        assertThat(repo.findAccessible(UUID.randomUUID(), a)).isEmpty();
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
        saveWithOwner(new Trip(b, "B's", "B", "PT", LocalDate.of(2027, 2, 1), LocalDate.of(2027, 2, 2), null));

        List<UUID> ids = repo.findAllAccessible(a, Limit.of(TripRepository.LIST_LIMIT)).stream()
                .map(v -> v.trip().getId()).toList();

        assertThat(ids).containsExactly(early, tieLow, tieHigh, late);
        assertThat(repo.findAllAccessible(b, Limit.of(TripRepository.LIST_LIMIT))).hasSize(1);
    }

    @Test
    void listIsCappedAt200AndKeepsTheEarliestTrips() {
        UUID owner = insertUser();
        sql201Trips(owner);
        assertThat(tripCount(owner)).isEqualTo(201);

        List<Trip> trips = repo.findAllAccessible(owner, Limit.of(TripRepository.LIST_LIMIT)).stream()
                .map(TripView::trip).toList();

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
        sql201Trips(me);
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

    // ---- PATCH / DELETE

    private ResultActions patchTrip(UUID user, Object id, String json) throws Exception {
        return mockMvc.perform(patch("/api/v1/trips/" + id).with(token(user))
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private ResultActions deleteTrip(UUID user, Object id) throws Exception {
        return mockMvc.perform(delete("/api/v1/trips/" + id).with(token(user)));
    }

    private Map<String, Object> row(UUID id) {
        return jdbc.queryForMap("SELECT * FROM trips WHERE id = ?", id);
    }

    private int tripExists(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM trips WHERE id = ?", Integer.class, id);
    }

    private UUID createdTrip(UUID user) throws Exception {
        return createViaApi(user, body());
    }

    @Test
    void partialPatchChangesOnlyTheSentFieldsAndMovesUpdatedAt() throws Exception {
        UUID me = newUser();
        Map<String, Object> req = body();
        req.put("description", "Notes");
        UUID id = createViaApi(me, req);
        Map<String, Object> before = row(id);

        String response = patchTrip(me, id, "{\"name\":\"  Lisboa  \",\"destinationCountry\":\"pt\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(13))
                .andExpect(jsonPath("$.role").value("OWNER"))
                .andExpect(jsonPath("$.memberCount").value(1))
                .andExpect(jsonPath("$.name").value("Lisboa"))
                .andExpect(jsonPath("$.destinationCountry").value("PT"))
                .andExpect(jsonPath("$.destinationCity").value("Rome"))
                .andExpect(jsonPath("$.startDate").value("2027-04-10"))
                .andExpect(jsonPath("$.endDate").value("2027-04-17"))
                .andExpect(jsonPath("$.description").value("Notes"))
                .andExpect(jsonPath("$.ownerId").value(me.toString()))
                .andReturn().getResponse().getContentAsString();

        Map<String, Object> after = row(id);
        assertThat(after.get("name")).isEqualTo("Lisboa");
        assertThat(after.get("destination_country")).isEqualTo("PT");
        assertThat(after.get("destination_city")).isEqualTo(before.get("destination_city"));
        assertThat(after.get("description")).isEqualTo("Notes");
        assertThat(after.get("created_at")).isEqualTo(before.get("created_at"));
        mockMvc.perform(get("/api/v1/trips/" + id).with(token(me)))
                .andExpect(content().json(response, JsonCompareMode.STRICT));

        // a real update moves updated_at strictly forward from the value read from the DB before it
        Instant updatedBefore = instant(before.get("updated_at"));
        Instant updatedAfter = dbUpdatedAt(id);
        assertThat(updatedAfter).isAfter(updatedBefore);
        assertThat(instant(after.get("created_at"))).isEqualTo(instant(before.get("created_at")));
        // the API reports exactly the persisted value (the DB keeps microseconds, JSON may carry nanos)
        assertThat(apiInstant(response, "updatedAt").truncatedTo(ChronoUnit.MICROS)).isEqualTo(updatedAfter);
        assertThat(apiInstant(response, "createdAt").truncatedTo(ChronoUnit.MICROS))
                .isEqualTo(instant(before.get("created_at")));

        // a second real update moves it forward again
        patchTrip(me, id, "{\"name\":\"Porto\"}").andExpect(status().isOk());
        assertThat(dbUpdatedAt(id)).isAfter(updatedAfter);
    }

    private Instant dbUpdatedAt(UUID id) {
        return jdbc.queryForObject("SELECT updated_at FROM trips WHERE id = ?", OffsetDateTime.class, id).toInstant();
    }

    private static Instant instant(Object timestamp) {
        return timestamp instanceof OffsetDateTime o ? o.toInstant() : ((java.sql.Timestamp) timestamp).toInstant();
    }

    private static Instant apiInstant(String json, String field) {
        return Instant.parse(JSON.readTree(json).get(field).asString());
    }

    @Test
    void explicitNullAndBlankClearTheDescriptionButAbsenceKeepsIt() throws Exception {
        UUID me = newUser();
        Map<String, Object> req = body();
        req.put("description", "Notes");
        UUID id = createViaApi(me, req);

        patchTrip(me, id, "{\"name\":\"B\"}").andExpect(status().isOk()).andExpect(jsonPath("$.description").value("Notes"));
        patchTrip(me, id, "{\"description\":null}").andExpect(status().isOk())
                .andExpect(jsonPath("$.description").value((Object) null));
        assertThat(row(id).get("description")).isNull();

        for (String clear : new String[] {"\"\"", "\"  \\n \""}) {
            patchTrip(me, id, "{\"description\":\"again\"}").andExpect(jsonPath("$.description").value("again"));
            patchTrip(me, id, "{\"description\":" + clear + "}").andExpect(status().isOk())
                    .andExpect(jsonPath("$.description").value((Object) null));
            assertThat(row(id).get("description")).isNull();
        }
    }

    @Test
    void invalidAndEmptyBodiesAre400AndLeaveTheRowUntouched() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        Map<String, Object> before = row(id);

        patchTrip(me, id, "{}").andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("No fields to update."))
                .andExpect(jsonPath("$.errors").doesNotExist());
        patchTrip(me, id, "{\"id\":\"" + UUID.randomUUID() + "\",\"ownerId\":\"" + UUID.randomUUID()
                + "\",\"createdAt\":\"2000-01-01T00:00:00Z\",\"updatedAt\":\"2000-01-01T00:00:00Z\"}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("No fields to update."));
        for (String field : new String[] {"name", "destinationCity", "destinationCountry", "startDate", "endDate"}) {
            for (String value : new String[] {"null", "\"\"", "\"   \""}) {
                patchTrip(me, id, "{\"" + field + "\":" + value + "}")
                        .andExpect(status().isBadRequest())
                        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                        .andExpect(jsonPath("$.errors[0].field").value(field))
                        .andExpect(jsonPath("$.errors[0].message").isString());
            }
        }
        patchTrip(me, id, "{\"destinationCountry\":\"xx\",\"name\":\"" + "n".repeat(101) + "\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors.length()").value(2))
                .andExpect(jsonPath("$.errors[?(@.field=='name')]").isNotEmpty())
                .andExpect(jsonPath("$.errors[?(@.field=='destinationCountry')]").isNotEmpty());
        patchTrip(me, id, "{\"name\":123}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("name"));
        patchTrip(me, id, "{\"startDate\":\"2027-02-30\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("startDate"));
        patchTrip(me, id, "{not json").andExpect(status().isBadRequest());

        assertThat(row(id)).isEqualTo(before);
    }

    @Test
    void dateBoundariesAndOneDatePatchesAreValidatedAgainstTheStoredDate() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me); // 2027-04-10 .. 2027-04-17

        // one-date patches that conflict with the stored other date are reported on the date that was sent
        patchTrip(me, id, "{\"startDate\":\"2027-04-18\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors.length()").value(1))
                .andExpect(jsonPath("$.errors[0].field").value("startDate"))
                .andExpect(jsonPath("$.errors[0].message").value("must not be after endDate"));
        patchTrip(me, id, "{\"endDate\":\"2027-04-09\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("endDate"))
                .andExpect(jsonPath("$.errors[0].message").value("must not be before startDate"));
        patchTrip(me, id, "{\"startDate\":\"2026-04-09\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("startDate"))
                .andExpect(jsonPath("$.errors[0].message").value("must be at most 365 days before endDate"));
        patchTrip(me, id, "{\"startDate\":\"2027-05-01\",\"endDate\":\"2027-04-01\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("endDate"));
        patchTrip(me, id, "{\"startDate\":\"1999-12-31\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("startDate"));
        patchTrip(me, id, "{\"endDate\":\"2101-01-01\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("endDate"));
        assertThat(row(id).get("start_date").toString()).isEqualTo("2027-04-10");
        assertThat(row(id).get("end_date").toString()).isEqualTo("2027-04-17");

        // 365 days apart is fine (2028 is a leap year: 2027-04-10 + 365 = 2028-04-09), 366 is not
        patchTrip(me, id, "{\"endDate\":\"2028-04-09\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.endDate").value("2028-04-09"));
        patchTrip(me, id, "{\"endDate\":\"2028-04-10\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("endDate"));
        // moving only the start forward inside the limit is accepted; equal dates are a valid one-day trip
        patchTrip(me, id, "{\"startDate\":\"2028-04-09\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.startDate").value("2028-04-09"));
        // both sent: valid even when each alone would conflict with the stored value
        patchTrip(me, id, "{\"startDate\":\"2030-01-01\",\"endDate\":\"2030-01-01\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.startDate").value("2030-01-01"))
                .andExpect(jsonPath("$.endDate").value("2030-01-01"));
        patchTrip(me, id, "{\"startDate\":\"2100-12-30\",\"endDate\":\"2100-12-31\"}").andExpect(status().isOk());
    }

    @Test
    void valuesEqualToTheStoredOnesReturn200AndDoNotTouchUpdatedAt() throws Exception {
        UUID me = newUser();
        Map<String, Object> req = body();
        req.put("description", "Notes");
        UUID id = createViaApi(me, req);
        Map<String, Object> before = row(id);
        String current = mockMvc.perform(get("/api/v1/trips/" + id).with(token(me))).andReturn().getResponse().getContentAsString();

        for (String same : new String[] {
                "{\"name\":\"Roma 2027\"}",
                "{\"name\":\" Roma 2027 \",\"destinationCountry\":\"it\",\"description\":\"Notes\"}",
                "{\"startDate\":\"2027-04-10\",\"endDate\":\"2027-04-17\",\"destinationCity\":\"Rome\"}",
                "{\"id\":\"" + UUID.randomUUID() + "\",\"name\":\"Roma 2027\"}"}) {
            patchTrip(me, id, same).andExpect(status().isOk()).andExpect(content().json(current, JsonCompareMode.STRICT));
        }
        assertThat(row(id)).isEqualTo(before);
        // updated_at is preserved exactly, and the API reports exactly the persisted value
        assertThat(dbUpdatedAt(id)).isEqualTo(instant(before.get("updated_at")));
        assertThat(apiInstant(current, "updatedAt").truncatedTo(ChronoUnit.MICROS)).isEqualTo(dbUpdatedAt(id));

        // clearing an already empty description is also a no-op
        patchTrip(me, id, "{\"description\":null}").andExpect(status().isOk());
        Map<String, Object> cleared = row(id);
        patchTrip(me, id, "{\"description\":\"\"}").andExpect(status().isOk());
        assertThat(row(id)).isEqualTo(cleared);
    }

    @Test
    void clientCannotSetIdOwnerCreatedAtOrUpdatedAt() throws Exception {
        UUID me = newUser();
        UUID victim = insertUser();
        UUID id = createdTrip(me);
        Map<String, Object> before = row(id);
        UUID otherId = UUID.randomUUID();

        patchTrip(me, id, "{\"name\":\"Changed\",\"id\":\"" + otherId + "\",\"ownerId\":\"" + victim
                + "\",\"createdAt\":\"2000-01-01T00:00:00Z\",\"updatedAt\":\"2000-01-01T00:00:00Z\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(id.toString()))
                .andExpect(jsonPath("$.ownerId").value(me.toString()))
                .andExpect(jsonPath("$.name").value("Changed"));

        Map<String, Object> after = row(id);
        assertThat(after.get("id")).isEqualTo(id);
        assertThat(after.get("owner_id")).isEqualTo(me);
        assertThat(after.get("created_at")).isEqualTo(before.get("created_at"));
        assertThat(instant(after.get("updated_at"))).isAfter(instant(before.get("updated_at")));
        assertThat(tripExists(otherId)).isZero();
        assertThat(tripCount(victim)).isZero();
    }

    @Test
    void anotherUserGetsTheSame404AsForAMissingTripWhateverTheBodyAndTheRowIsUntouched() throws Exception {
        UUID me = newUser();
        UUID other = newUser();
        UUID id = createdTrip(me);
        createdTrip(other);
        Map<String, Object> before = row(id);

        for (String body : new String[] {"{\"name\":\"Hijacked\"}", "{}", "{\"name\":\"\"}", "{\"startDate\":\"2099-01-01\"}",
                "{\"id\":\"x\"}"}) {
            String notOwned = patchTrip(other, id, body).andExpect(status().isNotFound())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.errors").doesNotExist())
                    .andReturn().getResponse().getContentAsString();
            String missing = patchTrip(other, UUID.randomUUID(), body).andExpect(status().isNotFound())
                    .andReturn().getResponse().getContentAsString();
            assertThat(notOwned).isEqualTo(missing);
        }
        String notOwnedDelete = deleteTrip(other, id).andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        String missingDelete = deleteTrip(other, UUID.randomUUID()).andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        assertThat(notOwnedDelete).isEqualTo(missingDelete);
        mockMvc.perform(get("/api/v1/trips/" + id).with(token(other))).andExpect(status().isNotFound())
                .andExpect(content().string(missingDelete));

        assertThat(row(id)).isEqualTo(before);
        mockMvc.perform(get("/api/v1/trips/" + id).with(token(me))).andExpect(status().isOk());
    }

    @Test
    void deleteThenGetListAndRepeatedDeleteBehaveAsMissing() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        UUID keep = createdTrip(me);

        deleteTrip(me, id).andExpect(status().isNoContent()).andExpect(content().string(""));

        assertThat(tripExists(id)).isZero();
        mockMvc.perform(get("/api/v1/trips/" + id).with(token(me))).andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/trips").with(token(me))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(keep.toString()));
        deleteTrip(me, id).andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Trip not found."));
        patchTrip(me, id, "{\"name\":\"x\"}").andExpect(status().isNotFound());
        assertThat(tripExists(keep)).isEqualTo(1);
        deleteTrip(me, "not-a-uuid").andExpect(status().isBadRequest());
        patchTrip(me, "not-a-uuid", "{\"name\":\"x\"}").andExpect(status().isBadRequest());
    }

    @Test
    void unauthenticatedPatchAndDeleteAre401AndChangeNothing() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        Map<String, Object> before = row(id);

        mockMvc.perform(patch("/api/v1/trips/" + id).contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"x\"}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(delete("/api/v1/trips/" + id)).andExpect(status().isUnauthorized());

        assertThat(row(id)).isEqualTo(before);
    }

    @Test
    void corsPreflightAllowsPatchAndDeleteFromTheConfiguredOrigin() throws Exception {
        for (String method : new String[] {"PATCH", "DELETE"}) {
            mockMvc.perform(options("/api/v1/trips/" + UUID.randomUUID())
                            .header("Origin", "http://localhost:8081")
                            .header("Access-Control-Request-Method", method)
                            .header("Access-Control-Request-Headers", "authorization,content-type"))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:8081"))
                    .andExpect(header().string("Access-Control-Allow-Methods", org.hamcrest.Matchers.containsString(method)));
        }
        mockMvc.perform(options("/api/v1/trips/" + UUID.randomUUID())
                        .header("Origin", "http://evil.example")
                        .header("Access-Control-Request-Method", "PATCH"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }

    /** Runs the tasks at the same moment on a pool and returns their results in order. */
    private <T> List<T> runTogether(List<java.util.concurrent.Callable<T>> tasks) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        CountDownLatch ready = new CountDownLatch(tasks.size());
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<T>> futures = new ArrayList<>();
            for (java.util.concurrent.Callable<T> task : tasks) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    assertTrue(go.await(30, TimeUnit.SECONDS), "start signal timed out");
                    return task.call();
                }));
            }
            assertTrue(ready.await(30, TimeUnit.SECONDS), "worker threads did not all start within 30s");
            go.countDown();
            List<T> results = new ArrayList<>();
            for (Future<T> f : futures) {
                results.add(f.get(60, TimeUnit.SECONDS)); // any exception or timeout fails the test
            }
            return results;
        } finally {
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).as("executor terminated").isTrue();
        }
    }

    // ---- row lock: a second connection holds the trip row, the HTTP operation must really wait for it

    private record Outcome(int status, String body) {
    }

    private static final java.util.regex.Pattern SELECT_FOR_UPDATE =
            java.util.regex.Pattern.compile("(?is)^\\s*select\\b.*\\bfor\\s+(no\\s+key\\s+)?update\\b.*");

    /**
     * A plain JDBC connection to the test database (never the application's pool), manual commit. Timeouts
     * mirror TestDatabase.verifyCurrentDatabase (connect/login 10s) plus a 60s socketTimeout. The socket
     * timeout only bounds a blocked read, i.e. a statement the holder itself is executing (all of them are
     * instant: they never wait for a lock, only the request thread does); an idle holder, which is what it
     * is while the request waits, is not affected. The connection is closed again if setup fails.
     */
    private static Connection openHolder() throws Exception {
        TestDatabase.Settings s = TestDatabase.settings();
        java.util.Properties props = new java.util.Properties();
        props.setProperty("user", s.username());
        props.setProperty("password", s.password());
        props.setProperty("connectTimeout", "10");
        props.setProperty("loginTimeout", "10");
        props.setProperty("socketTimeout", "60");
        Connection c = DriverManager.getConnection(s.url(), props);
        try {
            c.setAutoCommit(false);
            try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery("SELECT current_database()")) {
                rs.next();
                assertThat(rs.getString(1)).isEqualTo(s.databaseName());
            }
            return c;
        } catch (Throwable e) {
            closeHolder(c);
            throw e;
        }
    }

    /** Rolls back (frees any row lock) and then closes; never throws. */
    private static void closeHolder(Connection c) {
        if (c == null) {
            return;
        }
        try {
            c.rollback(); // no-op after commit
        } catch (Exception ignored) {
            // closing ends the transaction anyway
        }
        try {
            c.close();
        } catch (Exception ignored) {
            // nothing more to do
        }
    }

    @FunctionalInterface
    private interface HolderStep {
        void run(Connection holder) throws Exception;
    }

    private static void holderExec(Connection holder, String sql, Object... args) throws Exception {
        try (PreparedStatement ps = holder.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                ps.setObject(i + 1, args[i]);
            }
            ps.execute();
        }
    }

    private static int backendPid(Connection c) throws Exception {
        try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery("SELECT pg_backend_pid()")) {
            rs.next();
            return rs.getInt(1);
        }
    }

    /**
     * Runs {@code request} on another thread while {@code holder} owns the row lock, and proves the request
     * is blocked by the lock: the server reports a backend in wait_event_type 'Lock' that pg_blocking_pids
     * attributes to the holder, running a statement that matches {@code blockedStatement}. The database is
     * only observed (bounded polling for that state is the sole wait); nothing assumes how long anything
     * takes. Then, with the request provably not done, {@code whileBlocked} checks run, the holder is
     * released with {@code release}, and the request's outcome is returned. The holder is always rolled
     * back and closed first in finally, so a failed assertion can never leave the row locked.
     */
    private Outcome requestWaitingFor(String holderSql, UUID tripId, Callable<Outcome> request,
            java.util.regex.Pattern blockedStatement, HolderStep whileBlocked, HolderStep release) throws Exception {
        ExecutorService pool = Executors.newSingleThreadExecutor();
        Connection holder = null;
        try {
            holder = openHolder();
            holderExec(holder, holderSql, tripId);
            int holderPid = backendPid(holder);
            Future<Outcome> future = pool.submit(request);

            String waitingStatement = null;
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (waitingStatement == null) {
                assertThat(future.isDone()).as("the request finished instead of waiting for the row lock: %s",
                        future.isDone() ? future.get() : null).isFalse();
                assertThat(System.nanoTime()).as("the request never started waiting on a lock held by the holder")
                        .isLessThan(deadline);
                List<String> waiting = jdbc.queryForList("SELECT query FROM pg_stat_activity "
                        + "WHERE datname = current_database() AND wait_event_type = 'Lock' "
                        + "AND ? = ANY(pg_blocking_pids(pid))", String.class, holderPid);
                if (!waiting.isEmpty()) {
                    assertThat(waiting).hasSize(1);
                    waitingStatement = waiting.get(0);
                } else {
                    Thread.onSpinWait();
                    java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(10));
                }
            }
            assertThat(waitingStatement).matches(blockedStatement);
            assertThat(future.isDone()).as("request must still be waiting while the lock is held").isFalse();
            whileBlocked.run(holder);
            assertThat(future.isDone()).isFalse();

            release.run(holder);
            return future.get(30, TimeUnit.SECONDS);
        } finally {
            closeHolder(holder); // rollback then close, also when opening/setup failed above
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).as("executor terminated").isTrue();
        }
    }

    private Callable<Outcome> patchRequest(UUID user, UUID id, String json) {
        return () -> {
            var response = patchTrip(user, id, json).andReturn().getResponse();
            return new Outcome(response.getStatus(), response.getContentAsString());
        };
    }

    private Callable<Outcome> deleteRequest(UUID user, UUID id) {
        return () -> {
            var response = deleteTrip(user, id).andReturn().getResponse();
            return new Outcome(response.getStatus(), response.getContentAsString());
        };
    }

    @Test
    void patchWaitsForTheRowLockThenMergesAgainstTheCommittedStateOfTheHolder() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me); // Roma 2027 / Rome
        Instant createdUpdatedAt = dbUpdatedAt(id);
        java.util.concurrent.atomic.AtomicReference<Instant> holderUpdatedAt =
                new java.util.concurrent.atomic.AtomicReference<>();

        Outcome outcome = requestWaitingFor(
                "UPDATE trips SET name = 'Holder name', updated_at = clock_timestamp() WHERE id = ?", id,
                patchRequest(me, id, "{\"destinationCity\":\"Lisbon\"}"), SELECT_FOR_UPDATE,
                holder -> {
                    assertThat(row(id).get("name")).as("holder's change is not committed yet").isEqualTo("Roma 2027");
                    assertThat(dbUpdatedAt(id)).as("committed updated_at is still the original while blocked")
                            .isEqualTo(createdUpdatedAt);
                    try (PreparedStatement ps = holder.prepareStatement("SELECT updated_at FROM trips WHERE id = ?")) {
                        ps.setObject(1, id);
                        try (ResultSet rs = ps.executeQuery()) {
                            assertThat(rs.next()).isTrue();
                            holderUpdatedAt.set(rs.getObject(1, OffsetDateTime.class).toInstant());
                        }
                    }
                },
                Connection::commit);

        // the PATCH merged against the holder's committed name: the holder's change was not lost
        assertThat(outcome.status()).isEqualTo(200);
        var json = JSON.readTree(outcome.body());
        assertThat(json.get("name").asString()).isEqualTo("Holder name");
        assertThat(json.get("destinationCity").asString()).isEqualTo("Lisbon");
        Map<String, Object> stored = row(id);
        assertThat(stored.get("name")).isEqualTo("Holder name");
        assertThat(stored.get("destination_city")).isEqualTo("Lisbon");
        Instant persisted = dbUpdatedAt(id);
        assertThat(holderUpdatedAt.get()).as("holder's own updated_at").isNotNull().isAfter(createdUpdatedAt);
        assertThat(persisted).as("PATCH moved updated_at past the holder's committed value")
                .isAfter(holderUpdatedAt.get());
        assertThat(apiInstant(outcome.body(), "updatedAt").truncatedTo(ChronoUnit.MICROS)).isEqualTo(persisted);
    }

    @Test
    void anUnchangedPatchAlsoWaitsForTheRowLockAndLeavesTheRowAlone() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        Map<String, Object> before = row(id);
        Outcome outcome = requestWaitingFor("SELECT id FROM trips WHERE id = ? FOR UPDATE", id,
                patchRequest(me, id, "{\"name\":\"Roma 2027\"}"),
                SELECT_FOR_UPDATE, h -> { }, Connection::rollback);

        assertThat(outcome.status()).isEqualTo(200);
        assertThat(row(id)).isEqualTo(before);
    }

    @Test
    void patchWaitingForADeletingHolderIs404AfterItCommitsAndWritesNothing() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        Outcome outcome = requestWaitingFor("DELETE FROM trips WHERE id = ?", id,
                patchRequest(me, id, "{\"name\":\"Too late\"}"),
                SELECT_FOR_UPDATE, h -> assertThat(tripExists(id)).as("delete not committed yet").isEqualTo(1),
                Connection::commit);

        assertThat(outcome.status()).isEqualTo(404);
        assertThat(tripExists(id)).isZero();
    }

    @Test
    void deleteWaitsForTheRowLockAndThenDeletesTheRow() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        Outcome outcome = requestWaitingFor("SELECT id FROM trips WHERE id = ? FOR UPDATE", id,
                deleteRequest(me, id), SELECT_FOR_UPDATE,
                h -> assertThat(tripExists(id)).as("row still there while the delete waits").isEqualTo(1),
                Connection::rollback);

        assertThat(outcome.status()).isEqualTo(204);
        assertThat(tripExists(id)).isZero();
    }

    @Test
    void deleteWaitingForAnUpdatingHolderDeletesTheCommittedRow() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        Outcome outcome = requestWaitingFor("UPDATE trips SET name = 'Holder name' WHERE id = ?", id,
                deleteRequest(me, id), SELECT_FOR_UPDATE, h -> { }, Connection::commit);

        assertThat(outcome.status()).isEqualTo(204);
        assertThat(tripExists(id)).isZero();
    }

    @Test
    void concurrentPatchesOfTheSameTripKeepTheDateInvariantAndNeverFail() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me); // 2027-04-10 .. 2027-04-17
        String[] starts = {"2027-04-16", "2027-04-01", "2026-06-01", "2027-04-17", "2027-04-20"};
        String[] ends = {"2027-04-11", "2027-04-30", "2028-05-01", "2027-04-10", "2027-04-02"};
        for (int round = 0; round < 5; round++) {
            List<java.util.concurrent.Callable<Integer>> tasks = new ArrayList<>();
            for (int i = 0; i < starts.length; i++) {
                String start = starts[i];
                String end = ends[i];
                tasks.add(() -> patchTrip(me, id, "{\"startDate\":\"" + start + "\"}").andReturn().getResponse().getStatus());
                tasks.add(() -> patchTrip(me, id, "{\"endDate\":\"" + end + "\"}").andReturn().getResponse().getStatus());
            }
            for (int status : runTogether(tasks)) {
                assertThat(status).isIn(200, 400);
            }
            Map<String, Object> stored = row(id);
            LocalDate start = ((Date) stored.get("start_date")).toLocalDate();
            LocalDate end = ((Date) stored.get("end_date")).toLocalDate();
            assertThat(end).isAfterOrEqualTo(start);
            assertThat(java.time.temporal.ChronoUnit.DAYS.between(start, end)).isBetween(0L, 365L);
        }
    }

    @Test
    void concurrentPatchesOfDifferentFieldsAllSurvive() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        List<java.util.concurrent.Callable<Integer>> tasks = List.of(
                () -> patchTrip(me, id, "{\"name\":\"N\"}").andReturn().getResponse().getStatus(),
                () -> patchTrip(me, id, "{\"destinationCity\":\"C\"}").andReturn().getResponse().getStatus(),
                () -> patchTrip(me, id, "{\"destinationCountry\":\"PT\"}").andReturn().getResponse().getStatus(),
                () -> patchTrip(me, id, "{\"description\":\"D\"}").andReturn().getResponse().getStatus(),
                () -> patchTrip(me, id, "{\"endDate\":\"2027-04-20\"}").andReturn().getResponse().getStatus());

        assertThat(runTogether(tasks)).containsOnly(200);

        Map<String, Object> stored = row(id);
        assertThat(stored.get("name")).isEqualTo("N");
        assertThat(stored.get("destination_city")).isEqualTo("C");
        assertThat(stored.get("destination_country")).isEqualTo("PT");
        assertThat(stored.get("description")).isEqualTo("D");
        assertThat(stored.get("end_date").toString()).isEqualTo("2027-04-20");
    }

    @Test
    void concurrentPatchAndDeleteYieldOnlyOkOrNotFoundNeverAServerError() throws Exception {
        UUID me = newUser();
        for (int round = 0; round < 15; round++) {
            UUID id = createdTrip(me);
            List<java.util.concurrent.Callable<Integer>> tasks = new ArrayList<>();
            for (int i = 0; i < 3; i++) {
                String name = "P" + i;
                tasks.add(() -> patchTrip(me, id, "{\"name\":\"" + name + "\"}").andReturn().getResponse().getStatus());
            }
            tasks.add(() -> deleteTrip(me, id).andReturn().getResponse().getStatus());

            List<Integer> statuses = runTogether(tasks);

            assertThat(statuses.subList(0, 3)).allMatch(s -> s == 200 || s == 404);
            assertThat(statuses.get(3)).isEqualTo(204);
            assertThat(tripExists(id)).isZero();
        }
    }

    @Test
    void concurrentDeletesOfOneTripYieldExactlyOne204() throws Exception {
        UUID me = newUser();
        UUID id = createdTrip(me);
        List<java.util.concurrent.Callable<Integer>> tasks = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            tasks.add(() -> deleteTrip(me, id).andReturn().getResponse().getStatus());
        }
        List<Integer> statuses = runTogether(tasks);
        assertThat(statuses.stream().filter(s -> s == 204).count()).isEqualTo(1);
        assertThat(statuses.stream().filter(s -> s == 404).count()).isEqualTo(5);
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
