package com.tripsync.expense;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.tripsync.testsupport.TestDatabase;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A trip with an owner, two members (all prepared) and an outsider, and the money routes through MockMvc against
 * the migrated database. Every test deletes only what it created.
 */
abstract class ExpenseApiSupport {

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

    private final List<UUID> users = new ArrayList<>();
    UUID owner;
    UUID ana;
    UUID bob;
    UUID outsider;
    UUID trip;
    /** Participant ids by account. */
    final Map<UUID, UUID> ids = new LinkedHashMap<>();

    @BeforeEach
    void aTripWithThreePreparedMembers() throws Exception {
        owner = user("Olga");
        ana = user("Ana");
        bob = user("Bob");
        outsider = user("Zed");
        trip = trip(owner);
        join(trip, ana);
        join(trip, bob);
        ids.clear();
        prepare(owner).get("items").forEach(item -> ids.put(UUID.fromString(item.get("userId").asString()),
                UUID.fromString(item.get("participantId").asString())));
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        users.forEach(id -> jdbc.update("DELETE FROM trips WHERE owner_id = ?", id));
        users.forEach(id -> jdbc.update("DELETE FROM users WHERE id = ?", id));
        users.clear();
    }

    UUID user(String name) {
        UUID id = UUID.randomUUID();
        users.add(id);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, ?)", id, id + "@example.com", name);
        return id;
    }

    UUID trip(UUID by) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, by);
        return id;
    }

    void join(UUID tripId, UUID userId) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", tripId, userId);
    }

    void leaveSql(UUID userId) {
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, userId);
    }

    ResultActions send(UUID as, MockHttpServletRequestBuilder request) throws Exception {
        return mockMvc.perform(request.with(jwt().jwt(j -> j.subject(as.toString())
                .claim("email", as + "@example.com"))));
    }

    ResultActions send(UUID as, MockHttpServletRequestBuilder request, String body) throws Exception {
        return send(as, request.contentType(MediaType.APPLICATION_JSON).content(body));
    }

    String base() {
        return "/api/v1/trips/" + trip;
    }

    static JsonNode json(ResultActions result) throws Exception {
        return JSON.readTree(result.andReturn().getResponse().getContentAsString());
    }

    static int statusOf(ResultActions result) {
        return result.andReturn().getResponse().getStatus();
    }

    /** "201", or "409 expense_changed" with the problem's code. */
    static String outcome(ResultActions result) throws Exception {
        int status = statusOf(result);
        String body = result.andReturn().getResponse().getContentAsString();
        if (status < 400 || body.isEmpty()) {
            return String.valueOf(status);
        }
        JsonNode code = JSON.readTree(body).get("code");
        return code == null ? String.valueOf(status) : status + " " + code.asString();
    }

    ResultActions prepareCall(UUID as) throws Exception {
        return send(as, post(base() + "/finance/participants/prepare"));
    }

    JsonNode prepare(UUID as) throws Exception {
        ResultActions result = prepareCall(as);
        if (statusOf(result) != 200) {
            throw new AssertionError("prepare " + outcome(result));
        }
        return json(result);
    }

    ResultActions summaryCall(UUID as) throws Exception {
        return send(as, get(base() + "/finance"));
    }

    JsonNode summary(UUID as) throws Exception {
        return json(summaryCall(as));
    }

    /** As a client that has just read the settings: "expected" is what is stored now. */
    ResultActions settings(UUID as, String currency, Long budget) throws Exception {
        List<Map<String, Object>> stored = jdbc.queryForList(
                "SELECT currency, budget_minor FROM trips WHERE id = ?", trip);
        return settingsSeeing(as, currency, budget,
                stored.isEmpty() ? "EUR" : (String) stored.get(0).get("currency"),
                stored.isEmpty() ? null : (Long) stored.get(0).get("budget_minor"));
    }

    ResultActions settingsSeeing(UUID as, String currency, Long budget, String seenCurrency, Long seenBudget)
            throws Exception {
        return send(as, put(base() + "/finance/settings"), "{\"currency\":\"" + currency + "\",\"budgetMinor\":"
                + budget + ",\"expected\":{\"currency\":\"" + seenCurrency + "\",\"budgetMinor\":" + seenBudget + "}}");
    }

    ResultActions list(UUID as) throws Exception {
        return send(as, get(base() + "/expenses"));
    }

    /** A creation body: equal split between {@code people}, in EUR, with a new client key. */
    Map<String, Object> expense(long amount, UUID payer, UUID... people) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("clientKey", UUID.randomUUID().toString());
        body.put("currency", "EUR");
        body.put("description", "Dinner");
        body.put("category", "FOOD_AND_DRINK");
        body.put("amountMinor", amount);
        body.put("date", "2027-05-02");
        body.put("payerParticipantId", ids.get(payer).toString());
        body.put("splitMethod", "EQUAL");
        List<Map<String, Object>> shares = new ArrayList<>();
        for (UUID person : people) {
            shares.add(Map.of("participantId", ids.get(person).toString()));
        }
        body.put("shares", shares);
        return body;
    }

    static String text(Map<String, Object> body) {
        return JSON.writeValueAsString(body);
    }

    ResultActions create(UUID as, Map<String, Object> body) throws Exception {
        return send(as, post(base() + "/expenses"), text(body));
    }

    /** A created expense's id. */
    UUID created(UUID as, Map<String, Object> body) throws Exception {
        ResultActions result = create(as, body);
        if (statusOf(result) != 201) {
            throw new AssertionError("create " + result.andReturn().getResponse().getContentAsString());
        }
        return UUID.fromString(json(result).get("id").asString());
    }

    ResultActions replace(UUID as, UUID expenseId, int version, Map<String, Object> body) throws Exception {
        Map<String, Object> whole = new LinkedHashMap<>(body);
        whole.put("version", version);
        return send(as, put(base() + "/expenses/" + expenseId), text(whole));
    }

    ResultActions remove(UUID as, UUID expenseId) throws Exception {
        return send(as, delete(base() + "/expenses/" + expenseId));
    }

    // ---- settlements

    /** A recording body in EUR, with a new client key. */
    Map<String, Object> payment(long amount, UUID from, UUID to) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("clientKey", UUID.randomUUID().toString());
        body.put("currency", "EUR");
        body.put("fromParticipantId", ids.get(from).toString());
        body.put("toParticipantId", ids.get(to).toString());
        body.put("amountMinor", amount);
        body.put("date", "2027-05-03");
        return body;
    }

    ResultActions pay(UUID as, Map<String, Object> body) throws Exception {
        return send(as, post(base() + "/settlements"), text(body));
    }

    /** A recorded payment's id. */
    UUID paid(UUID as, Map<String, Object> body) throws Exception {
        ResultActions result = pay(as, body);
        if (statusOf(result) != 201) {
            throw new AssertionError("pay " + result.andReturn().getResponse().getContentAsString());
        }
        return UUID.fromString(json(result).get("id").asString());
    }

    ResultActions payments(UUID as) throws Exception {
        return send(as, get(base() + "/settlements"));
    }

    ResultActions unpay(UUID as, UUID settlementId) throws Exception {
        return send(as, delete(base() + "/settlements/" + settlementId));
    }

    /** Settlements of 1 from the owner to Ana, written directly. */
    void seedPayments(int count, boolean deleted) {
        jdbc.update("INSERT INTO settlements (trip_id, currency, from_participant_id, to_participant_id, "
                + "amount_minor, paid_on, created_by, client_key, create_fingerprint, deleted_at, deleted_by) "
                + "SELECT ?, 'EUR', ?, ?, 1, date '2027-05-02', ?, gen_random_uuid(), repeat('0', 64), "
                + "CASE WHEN ? THEN now() END, CASE WHEN ? THEN ?::uuid END FROM generate_series(1, ?)",
                trip, ids.get(owner), ids.get(ana), owner, deleted, deleted, owner, count);
    }

    Map<String, Object> row(UUID expenseId) {
        return jdbc.queryForMap("SELECT * FROM expenses WHERE id = ?", expenseId);
    }

    int count(String fromWhereTrip) {
        return jdbc.queryForObject("SELECT count(*) FROM " + fromWhereTrip, Integer.class, trip);
    }

    /** Valid expenses of 1 paid and owed by the owner, in one statement and so one transaction. */
    void seed(int count, boolean deleted) {
        UUID payer = ids.get(owner);
        jdbc.update("WITH e AS (INSERT INTO expenses (trip_id, currency, description, category, amount_minor, "
                + "expense_date, payer_id, split_method, created_by, client_key, create_fingerprint, deleted_at, "
                + "deleted_by) SELECT ?, 'EUR', 'D', 'OTHER', 1, date '2027-05-02', ?, 'EQUAL', ?, "
                + "gen_random_uuid(), repeat('0', 64), CASE WHEN ? THEN now() END, CASE WHEN ? THEN ?::uuid END "
                + "FROM generate_series(1, ?) RETURNING id) "
                + "INSERT INTO expense_shares SELECT id, ?, ?, 1 FROM e",
                trip, payer, owner, deleted, deleted, owner, count, trip, payer);
    }
}
