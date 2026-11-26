package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.TestDatabase;
import java.time.Instant;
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
import org.junit.jupiter.api.AfterEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * Helpers shared by the membership and invitation tests. Every test uses random ids and deletes only what it
 * created: activities and invitations first (they reference users), then member rows, then the trips of its users (their remaining member rows go by cascade), then the
 * users (FK order).
 */
abstract class TripDbTestSupport {

    static final JsonMapper JSON = new JsonMapper();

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

    @Autowired
    TransactionTemplate tx;

    final List<UUID> users = new ArrayList<>();

    /** A fresh user id; the row is created by the test (insertUser) or by the first POST. */
    UUID newUser() {
        UUID id = UUID.randomUUID();
        users.add(id);
        return id;
    }

    UUID insertUser() {
        return insertUser("Test");
    }

    UUID insertUser(String displayName) {
        UUID id = newUser();
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, ?)", id, id + "@example.com", displayName);
        return id;
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        // First, for every user: activities reference their author without cascade, and an author may be handled
        // before the owner whose trip deletion would take them.
        for (UUID id : users) {
            jdbc.update("DELETE FROM activities WHERE created_by = ?", id);
        }
        for (UUID id : users) {
            jdbc.update("DELETE FROM trip_invitations WHERE invited_by = ? OR accepted_by = ? OR invitee_user_id = ?", id, id, id);
            jdbc.update("DELETE FROM trip_members WHERE user_id = ? AND role = 'MEMBER'", id);
            jdbc.update("DELETE FROM trips WHERE owner_id = ?", id);
            jdbc.update("DELETE FROM users WHERE id = ?", id);
        }
        users.clear();
    }

    static RequestPostProcessor token(UUID sub) {
        return jwt().jwt(j -> j.subject(sub.toString()).claim("email", sub + "@example.com"));
    }

    static Map<String, Object> body() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("name", "Roma 2027");
        body.put("destinationCity", "Rome");
        body.put("destinationCountry", "it");
        body.put("startDate", "2027-04-10");
        body.put("endDate", "2027-04-17");
        return body;
    }

    ResultActions postTrip(UUID user, Map<String, Object> body) throws Exception {
        return mockMvc.perform(post("/api/v1/trips").with(token(user)).contentType(MediaType.APPLICATION_JSON)
                .content(JSON.writeValueAsString(body)));
    }

    UUID createViaApi(UUID user, Map<String, Object> body) throws Exception {
        String response = postTrip(user, body).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return UUID.fromString(JSON.readTree(response).get("id").asString());
    }

    UUID createdTrip(UUID user) throws Exception {
        return createViaApi(user, body());
    }

    /** A trip owned by {@code owner}, created directly (no API call): trip + OWNER row in one statement. */
    UUID sqlTrip(UUID owner, String start) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'C', 'PT', ?::date, ?::date) RETURNING id, owner_id) "
                + "INSERT INTO trip_members (trip_id, user_id, role) SELECT id, owner_id, 'OWNER' FROM t",
                id, owner, start, start);
        return id;
    }

    /** Adds an existing user as a plain MEMBER (the invitation flow does not exist yet). */
    void addMember(UUID tripId, UUID userId) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", tripId, userId);
    }

    void addMember(UUID tripId, UUID userId, Instant joinedAt) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role, joined_at) VALUES (?, ?, 'MEMBER', ?::timestamptz)",
                tripId, userId, joinedAt.toString());
    }

    /** A new user that is a plain member of the trip. */
    UUID newMemberOf(UUID tripId) {
        UUID user = insertUser();
        addMember(tripId, user);
        return user;
    }

    int memberRows(UUID tripId) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_members WHERE trip_id = ?", Integer.class, tripId);
    }

    boolean isMember(UUID tripId, UUID userId) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_members WHERE trip_id = ? AND user_id = ?",
                Integer.class, tripId, userId) == 1;
    }

    int tripExists(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM trips WHERE id = ?", Integer.class, id);
    }

    Map<String, Object> row(UUID id) {
        return jdbc.queryForMap("SELECT * FROM trips WHERE id = ?", id);
    }

    ResultActions getTrip(UUID user, Object id) throws Exception {
        return mockMvc.perform(get("/api/v1/trips/" + id).with(token(user)));
    }

    ResultActions patchTrip(UUID user, Object id, String json) throws Exception {
        return mockMvc.perform(patch("/api/v1/trips/" + id).with(token(user))
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    ResultActions deleteTrip(UUID user, Object id) throws Exception {
        return mockMvc.perform(delete("/api/v1/trips/" + id).with(token(user)));
    }

    ResultActions listMembers(UUID user, Object tripId) throws Exception {
        return mockMvc.perform(get("/api/v1/trips/" + tripId + "/members").with(token(user)));
    }

    ResultActions removeMember(UUID caller, Object tripId, Object target) throws Exception {
        return mockMvc.perform(delete("/api/v1/trips/" + tripId + "/members/" + target).with(token(caller)));
    }

    ResultActions leave(UUID user, Object tripId) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + tripId + "/leave").with(token(user)));
    }

    static int statusOf(ResultActions result) {
        return result.andReturn().getResponse().getStatus();
    }

    /** Runs the tasks at the same moment on a pool and returns their results in order. */
    <T> List<T> runTogether(List<Callable<T>> tasks) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        CountDownLatch ready = new CountDownLatch(tasks.size());
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<T>> futures = new ArrayList<>();
            for (Callable<T> task : tasks) {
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

    /** The SQLSTATE at the root of a (possibly wrapped) exception, or null. */
    static String sqlState(Throwable t) {
        for (int depth = 0; t != null && depth < 30; depth++, t = t.getCause()) {
            if (t instanceof java.sql.SQLException e && e.getSQLState() != null) {
                return e.getSQLState();
            }
        }
        return null;
    }

    /** Every message in the cause chain, joined (constraint names live in the deepest ones). */
    static String messages(Throwable t) {
        StringBuilder all = new StringBuilder();
        for (int depth = 0; t != null && depth < 30; depth++, t = t.getCause()) {
            all.append(t.getMessage()).append(" | ");
        }
        return all.toString();
    }
}
