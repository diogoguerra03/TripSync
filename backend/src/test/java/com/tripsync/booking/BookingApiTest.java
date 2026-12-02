package com.tripsync.booking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.tripsync.testsupport.TestDatabase;
import jakarta.persistence.EntityManagerFactory;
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
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The booking routes against the migrated database: access, rules, links, limits, concurrency and snapshots. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=8",
        "spring.jpa.properties.hibernate.generate_statistics=true",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class BookingApiTest {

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
    JdbcTemplate jdbc;
    @Autowired
    TransactionTemplate tx;
    @Autowired
    EntityManagerFactory entities;

    private final List<UUID> users = new ArrayList<>();
    private UUID owner;
    private UUID ana;
    private UUID bob;
    private UUID outsider;
    private UUID trip;

    @BeforeEach
    void aTripWithTwoMembers() {
        owner = user();
        ana = user();
        bob = user();
        outsider = user();
        trip = trip(owner);
        join(trip, ana);
        join(trip, bob);
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        users.forEach(id -> jdbc.update("DELETE FROM trips WHERE owner_id = ?", id));
        users.forEach(id -> jdbc.update("DELETE FROM users WHERE id = ?", id));
        users.clear();
    }

    // ---- fixtures

    private UUID user() {
        UUID id = UUID.randomUUID();
        users.add(id);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        return id;
    }

    private UUID trip(UUID by) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, by);
        return id;
    }

    private void join(UUID tripId, UUID userId) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", tripId, userId);
    }

    private UUID activity(UUID tripId, String title) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO activities (id, trip_id, title, position, created_by) VALUES (?, ?, ?, 0, ?)", id,
                tripId, title, owner);
        return id;
    }

    /** A live expense of 1 with its one share, in one statement (so one transaction), created by the owner. */
    private UUID expense(UUID tripId, String description) {
        jdbc.update("INSERT INTO trip_participants (id, trip_id, user_id) VALUES (gen_random_uuid(), ?, ?) "
                + "ON CONFLICT DO NOTHING", tripId, owner);
        UUID payer = jdbc.queryForObject("SELECT id FROM trip_participants WHERE trip_id = ? AND user_id = ?",
                UUID.class, tripId, owner);
        UUID id = UUID.randomUUID();
        jdbc.update("WITH e AS (INSERT INTO expenses (id, trip_id, currency, description, category, amount_minor, "
                + "expense_date, payer_id, split_method, created_by, client_key, create_fingerprint) "
                + "VALUES (?, ?, 'EUR', ?, 'OTHER', 12345, date '2027-05-02', ?, 'EQUAL', ?, gen_random_uuid(), "
                + "repeat('0', 64)) RETURNING id) INSERT INTO expense_shares SELECT id, ?, ?, 12345 FROM e", id,
                tripId, description, payer, owner, tripId, payer);
        return id;
    }

    private void softDelete(UUID expense) {
        jdbc.update("UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE id = ?", owner, expense);
    }

    private void seedBookings(int howMany, UUID activity, UUID expense) {
        jdbc.update("INSERT INTO bookings (trip_id, category, title, created_by, activity_id, expense_id) "
                + "SELECT ?, 'OTHER', 'S', ?, CAST(? AS uuid), CAST(? AS uuid) FROM generate_series(1, ?)", trip, owner,
                activity == null ? null : activity.toString(), expense == null ? null : expense.toString(), howMany);
    }

    // ---- requests

    private ResultActions send(UUID as, MockHttpServletRequestBuilder request, String body) throws Exception {
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(body);
        }
        return mockMvc.perform(request.with(jwt().jwt(j -> j.subject(as.toString())
                .claim("email", as + "@example.com"))));
    }

    private String base() {
        return "/api/v1/trips/" + trip + "/bookings";
    }

    private static String outcome(ResultActions result) throws Exception {
        var response = result.andReturn().getResponse();
        if (response.getStatus() < 400 || response.getContentAsString().isEmpty()) {
            return String.valueOf(response.getStatus());
        }
        JsonNode code = JSON.readTree(response.getContentAsString()).get("code");
        return code == null ? String.valueOf(response.getStatus()) : response.getStatus() + " " + code.asString();
    }

    private static JsonNode json(ResultActions result) throws Exception {
        return JSON.readTree(result.andReturn().getResponse().getContentAsString());
    }

    /** A JSON object from key, value pairs; a null value is an explicit JSON null. */
    private static String obj(Object... pairs) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            map.put((String) pairs[i], pairs[i + 1]);
        }
        return JSON.writeValueAsString(map);
    }

    private JsonNode all(UUID as) throws Exception {
        return json(send(as, get(base()), null)).get("items");
    }

    private ResultActions create(UUID as, Object... pairs) throws Exception {
        return send(as, post(base()), obj(pairs));
    }

    private JsonNode created(UUID as, Object... pairs) throws Exception {
        ResultActions result = create(as, pairs);
        assertThat(outcome(result)).isEqualTo("201");
        return json(result);
    }

    private ResultActions change(UUID as, JsonNode booking, Object... pairs) throws Exception {
        return change(as, id(booking), booking.get("version").asInt(), pairs);
    }

    private ResultActions change(UUID as, UUID booking, int version, Object... pairs) throws Exception {
        Object[] withVersion = new Object[pairs.length + 2];
        withVersion[0] = "version";
        withVersion[1] = version;
        System.arraycopy(pairs, 0, withVersion, 2, pairs.length);
        return send(as, patch(base() + "/" + booking), obj(withVersion));
    }

    private static UUID id(JsonNode node) {
        return UUID.fromString(node.get("id").asString());
    }

    private JsonNode stored(UUID booking) throws Exception {
        for (JsonNode node : all(owner)) {
            if (id(node).equals(booking)) {
                return node;
            }
        }
        throw new AssertionError("no such booking");
    }

    /** The same booking as two readers see it: canDelete is the reader's, everything else is the booking's. */
    private static JsonNode asBooking(JsonNode booking) {
        var copy = booking.deepCopy();
        ((tools.jackson.databind.node.ObjectNode) copy).remove("canDelete");
        return copy;
    }

    private static java.time.Instant updatedAt(JsonNode booking) {
        return java.time.Instant.parse(booking.get("updatedAt").asString());
    }

    /** A real change: the version moves by exactly one and updatedAt moves forward. */
    private static void assertChangedOnce(JsonNode before, JsonNode after) {
        assertThat(after.get("version").asInt()).isEqualTo(before.get("version").asInt() + 1);
        assertThat(updatedAt(after)).isAfter(updatedAt(before));
    }

    private static void names(JsonNode node, List<String> into) {
        if (node.isObject()) {
            node.propertyNames().forEach(n -> {
                into.add(n);
                names(node.get(n), into);
            });
        } else if (node.isArray()) {
            node.forEach(n -> names(n, into));
        }
    }

    private int count() {
        return jdbc.queryForObject("SELECT count(*) FROM bookings WHERE trip_id = ?", Integer.class, trip);
    }

    private static List<String> titles(JsonNode nodes) {
        List<String> titles = new ArrayList<>();
        nodes.forEach(n -> titles.add(n.get("title").asString()));
        return titles;
    }

    private static List<String> errors(ResultActions result) throws Exception {
        List<String> out = new ArrayList<>();
        JsonNode errors = json(result).get("errors");
        if (errors != null) {
            errors.forEach(e -> out.add(e.get("field").asString() + ":" + e.get("code").asString()));
        }
        return out;
    }

    // ---- access

    @Test
    void outsidersAndFormerMembersFindNoTripOnAnyRouteAndNothingIsReadOrWritten() throws Exception {
        UUID booking = id(created(owner, "title", "Flight", "category", "FLIGHT"));
        UUID former = user();
        join(trip, former);
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, former);

        for (UUID stranger : List.of(outsider, former)) {
            String one = base() + "/" + booking;
            for (var request : List.of(get(base()), get(base() + "?category=nonsense"), post(base()), patch(one),
                    delete(one))) {
                // A body or a filter that would be a 4xx for a member: authorization comes first.
                ResultActions result = send(stranger, request, "nonsense");
                assertThat(outcome(result)).isEqualTo("404");
                assertThat(json(result).get("detail").asString()).isEqualTo("Trip not found.");
            }
        }
        assertThat(count()).isEqualTo(1);
    }

    @Test
    void aBookingIsAddressedByItsTripAndNeverReachedThroughAnother() throws Exception {
        UUID booking = id(created(owner, "title", "Flight", "category", "FLIGHT"));
        UUID other = trip(owner);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER') ON CONFLICT DO NOTHING",
                other, ana);

        String through = "/api/v1/trips/" + other + "/bookings/" + booking;
        assertThat(outcome(send(owner, patch(through), obj("version", 0, "title", "Hijacked"))))
                .isEqualTo("404 booking_not_found");
        assertThat(outcome(send(owner, delete(through), null))).isEqualTo("404 booking_not_found");
        assertThat(stored(booking).get("title").asString()).isEqualTo("Flight");
        assertThat(outcome(send(owner, get("/api/v1/trips/" + other + "/bookings"), null))).isEqualTo("200");
    }

    @Test
    void badIdsAndBodiesAreRefusedWithoutEchoingThem() throws Exception {
        ResultActions badId = send(owner, patch(base() + "/not-an-id"), obj("version", 0));
        assertThat(outcome(badId)).isEqualTo("400");
        assertThat(badId.andReturn().getResponse().getContentAsString()).doesNotContain("not-an-id");
        assertThat(outcome(send(owner, post(base()), "nonsense"))).isEqualTo("400");
        assertThat(outcome(send(owner, post(base()), "[]"))).isEqualTo("400");
        assertThat(outcome(send(owner, post(base()), "{\"title\":\"a\",\"title\":\"b\",\"category\":\"OTHER\"}")))
                .isEqualTo("400");
        assertThat(outcome(send(owner, post(base()), "{\"title\":\"" + "x".repeat(40_000) + "\",\"category\":\"OTHER\"}")))
                .isEqualTo("400");
        assertThat(count()).isZero();
    }

    @Test
    void everyMemberReadsCreatesAndEditsButOnlyTheOwnerOrTheCreatorDeletes() throws Exception {
        JsonNode byAna = created(ana, "title", "Ana's", "category", "OTHER");
        JsonNode byOwner = created(owner, "title", "Owner's", "category", "OTHER");
        assertThat(byAna.get("canDelete").asBoolean()).isTrue();
        assertThat(all(ana).get(0).get("canDelete").asBoolean()).isTrue();
        assertThat(all(ana).get(1).get("canDelete").asBoolean()).isFalse();
        assertThat(all(bob).get(0).get("canDelete").asBoolean()).isFalse();
        assertThat(all(owner).get(1).get("canDelete").asBoolean()).isTrue();

        assertThat(outcome(change(bob, byOwner, "title", "Renamed by bob"))).isEqualTo("200");
        assertThat(outcome(send(bob, delete(base() + "/" + id(byAna)), null))).isEqualTo("403");
        assertThat(outcome(send(ana, delete(base() + "/" + id(byOwner)), null))).isEqualTo("403");
        assertThat(count()).isEqualTo(2);

        assertThat(outcome(send(ana, delete(base() + "/" + id(byAna)), null))).isEqualTo("204");
        assertThat(outcome(send(owner, delete(base() + "/" + id(byOwner)), null))).isEqualTo("204");
        assertThat(count()).isZero();

        // The owner deletes what a member made, also after that member left; the creator who left finds no trip.
        JsonNode again = created(ana, "title", "Again", "category", "OTHER");
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, ana);
        assertThat(outcome(send(ana, delete(base() + "/" + id(again)), null))).isEqualTo("404");
        assertThat(outcome(send(owner, delete(base() + "/" + id(again)), null))).isEqualTo("204");
        assertThat(outcome(send(owner, delete(base() + "/" + id(again)), null))).isEqualTo("404 booking_not_found");
    }

    // ---- create, read, list

    @Test
    void aMinimalBookingIsPlannedUnversionedAndHasNoLinksOrMoney() throws Exception {
        ResultActions result = create(ana, "title", "  Hotel  ", "category", "ACCOMMODATION");
        assertThat(outcome(result)).isEqualTo("201");
        assertThat(result.andReturn().getResponse().getHeader("Location")).startsWith(base() + "/");
        JsonNode b = json(result);
        assertThat(b.get("title").asString()).isEqualTo("Hotel");
        assertThat(b.get("status").asString()).isEqualTo("PLANNED");
        assertThat(b.get("version").asInt()).isZero();
        assertThat(b.get("category").asString()).isEqualTo("ACCOMMODATION");
        assertThat(b.get("durationMinutes").isNull()).isTrue();
        assertThat(b.get("activity").isNull()).isTrue();
        assertThat(b.get("expense").isNull()).isTrue();
        assertThat(b.get("expenseDeleted").asBoolean()).isFalse();
        assertThat(b.get("createdAt").asString()).isNotBlank();
        List<String> fields = new ArrayList<>();
        b.propertyNames().forEach(fields::add);
        assertThat(fields).noneMatch(f -> f.toLowerCase().contains("amount") || f.toLowerCase().contains("currency")
                || f.toLowerCase().contains("price") || f.toLowerCase().contains("cost"));
    }

    @Test
    void aFullBookingRoundTripsEveryField() throws Exception {
        JsonNode b = created(owner, "title", "Lisbon to Tokyo", "category", "FLIGHT", "status", "BOOKED",
                "provider", "Some Air", "confirmationRef", "ABC123", "startDate", "2027-05-01", "startTime", "10:15",
                "startTimeZone", "Europe/Lisbon", "endDate", "2027-05-02", "endTime", "07:45", "endTimeZone",
                "Asia/Tokyo", "origin", "LIS", "destination", "HND", "locationName", "Terminal 1", "address", "Somewhere 1",
                "url", "HTTPS://Air.Example.com/trip?id=1", "notes", "Window seat\nVegetarian");
        assertThat(b.get("startTime").asString()).isEqualTo("10:15");
        assertThat(b.get("endTimeZone").asString()).isEqualTo("Asia/Tokyo");
        assertThat(b.get("url").asString()).isEqualTo("https://air.example.com/trip?id=1");
        assertThat(b.get("notes").asString()).isEqualTo("Window seat\nVegetarian");
        // 10:15 WEST (09:15 UTC) -> 07:45 JST next day (22:45 UTC) = 13h30
        assertThat(b.get("durationMinutes").asLong()).isEqualTo(13 * 60 + 30);
        JsonNode listed = stored(id(b));
        assertThat(listed).isEqualTo(b);
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM bookings WHERE id = ?", id(b));
        assertThat(row.get("start_tz")).isEqualTo("Europe/Lisbon");
        assertThat(row.get("start_time").toString()).isEqualTo("10:15:00");
    }

    @Test
    void theListIsOrderedByStartThenCreationWithUndatedAndUntimedLastAndFiltersAreExact() throws Exception {
        created(owner, "title", "undated", "category", "OTHER");
        created(owner, "title", "late day", "category", "TRAIN", "startDate", "2027-05-05");
        created(owner, "title", "untimed", "category", "ACCOMMODATION", "status", "BOOKED", "startDate",
                "2027-05-02");
        created(owner, "title", "noon", "category", "FLIGHT", "startDate", "2027-05-02", "startTime", "12:00");
        created(owner, "title", "morning", "category", "FLIGHT", "status", "BOOKED", "startDate", "2027-05-02",
                "startTime", "08:00");
        created(owner, "title", "tie", "category", "FLIGHT", "startDate", "2027-05-02", "startTime", "08:00");

        assertThat(titles(all(ana))).containsExactly("morning", "tie", "noon", "untimed", "late day", "undated");
        assertThat(titles(json(send(ana, get(base() + "?category=FLIGHT"), null)).get("items")))
                .containsExactly("morning", "tie", "noon");
        assertThat(titles(json(send(ana, get(base() + "?status=BOOKED"), null)).get("items")))
                .containsExactly("morning", "untimed");
        assertThat(titles(json(send(ana, get(base() + "?status=BOOKED&category=FLIGHT"), null)).get("items")))
                .containsExactly("morning");
        assertThat(titles(json(send(ana, get(base() + "?status=CANCELLED"), null)).get("items"))).isEmpty();
        assertThat(titles(json(send(ana, get(base() + "?category=&status="), null)).get("items"))).hasSize(6);

        for (String bad : List.of("?category=flight", "?category=NOPE", "?status=done", "?category=FLIGHT,TRAIN",
                "?category=FLIGHT&category=TRAIN", "?status=%00")) {
            ResultActions result = send(ana, get(base() + bad), null);
            assertThat(outcome(result)).isEqualTo("422 validation_failed");
            assertThat(result.andReturn().getResponse().getContentAsString()).doesNotContain("NOPE");
        }
    }

    // ---- validation

    @Test
    void theValidationMatrixAnswers422WithTheFieldAndCodeAndNeverTheValue() throws Exception {
        Map<String, String> cases = new LinkedHashMap<>();
        cases.put(obj(), "category:required,title:required");
        cases.put(obj("title", "", "category", "OTHER"), "title:required");
        cases.put(obj("title", "    ", "category", "OTHER"), "title:required");
        cases.put(obj("title", "x".repeat(101), "category", "OTHER"), "title:too_long");
        cases.put(obj("title", "a\tb", "category", "OTHER"), "title:invalid_text");
        cases.put(obj("title", "a", "category", "OTHER", "notes", "x\u0000y"), "notes:invalid_text");
        cases.put(obj("title", "a", "category", "OTHER", "confirmationRef", "A".repeat(65)), "confirmationRef:too_long");
        cases.put(obj("title", "a", "category", "TAXI"), "category:invalid_value");
        cases.put(obj("title", "a", "category", "OTHER", "status", "DONE"), "status:invalid_value");
        // urls
        for (String url : List.of("http://example.com", "javascript:alert(1)", "https://user:pw@example.com",
                "https://localhost/x", "https://127.0.0.1/", "https://[::1]/", "https://exa mple.com", "//example.com",
                "https://example.com/\u0001", "https://example", "ftp://example.com/x", "https://example.com/" + "a".repeat(500))) {
            cases.put(obj("title", "a", "category", "OTHER", "url", url), "url:invalid_url");
        }
        // zones
        for (String zone : List.of("+02:00", "UTC+2", "Z", "GMT", "EST", "Etc/GMT-2", "europe/lisbon", "Mars/Base")) {
            cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "10:00",
                    "startTimeZone", zone), "startTimeZone:invalid_time_zone");
        }
        // endpoint structure
        cases.put(obj("title", "a", "category", "FLIGHT", "startTime", "10:00"), "startTime:time_requires_date");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "startTimeZone", "Europe/Lisbon"),
                "startTimeZone:time_zone_requires_time");
        cases.put(obj("title", "a", "category", "FLIGHT", "endDate", "2027-05-01"), "endDate:end_requires_start");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "endTime", "10:00"),
                "endTime:time_requires_date");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-02-30"), "startDate:invalid_date");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "25:00"),
                "startTime:invalid_time");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "10:00:30"),
                "startTime:invalid_time");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "1800-01-01"), "startDate:invalid_date");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", 20270501), "startDate:invalid_date");
        // order
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-02", "endDate", "2027-05-01"),
                "endDate:end_before_start");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "10:00", "endDate",
                "2027-05-01", "endTime", "09:00"), "endDate:end_before_start");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "10:00",
                "startTimeZone", "Europe/Lisbon", "endDate", "2027-05-01", "endTime", "17:00", "endTimeZone",
                "Asia/Tokyo"), "endDate:end_before_start");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "endDate", "2027-10-31",
                "endTime", "01:30", "endTimeZone", "Europe/Lisbon"), "endTime:ambiguous_local_time");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "endDate", "2027-05-02",
                "endTimeZone", "Europe/Lisbon"), "endTimeZone:time_zone_requires_time");
        // dst
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-03-28", "startTime", "01:30",
                "startTimeZone", "Europe/Lisbon"), "startTime:nonexistent_local_time");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-10-31", "startTime", "01:30",
                "startTimeZone", "Europe/Lisbon"), "startTime:ambiguous_local_time");
        cases.put(obj("title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "endDate", "2027-03-28",
                "endTime", "01:30", "endTimeZone", "Europe/Lisbon"), "endTime:nonexistent_local_time");
        // category fields
        for (String category : List.of("ACCOMMODATION", "RESTAURANT", "ACTIVITY", "OTHER")) {
            cases.put(obj("title", "a", "category", category, "origin", "x"), "origin:not_allowed_for_category");
            cases.put(obj("title", "a", "category", category, "destination", "x"), "destination:not_allowed_for_category");
        }
        // links
        cases.put(obj("title", "a", "category", "OTHER", "activityId", "x"), "activityId:invalid_id");
        cases.put(obj("title", "a", "category", "OTHER", "activityId", UUID.randomUUID().toString()),
                "activityId:activity_not_found");
        cases.put(obj("title", "a", "category", "OTHER", "expenseId", UUID.randomUUID().toString()),
                "expenseId:expense_not_found");

        List<String> wrong = new ArrayList<>();
        for (var entry : cases.entrySet()) {
            ResultActions result = send(ana, post(base()), entry.getKey());
            String outcome = outcome(result);
            List<String> got = errors(result).stream().sorted().toList();
            List<String> expected = List.of(entry.getValue().split(",")).stream().sorted().toList();
            if (!outcome.equals("422 validation_failed") || !got.equals(expected)) {
                wrong.add(entry.getKey().substring(0, Math.min(120, entry.getKey().length())) + " -> " + outcome + " "
                        + got);
            }
        }
        assertThat(wrong).isEmpty();
        assertThat(count()).isZero();
    }

    @Test
    void anEastToWestFlightThatLandsEarlierOnTheClockIsValid() throws Exception {
        JsonNode b = created(owner, "title", "Tokyo to LA", "category", "FLIGHT", "startDate", "2027-05-01",
                "startTime", "17:00", "startTimeZone", "Asia/Tokyo", "endDate", "2027-05-01", "endTime", "10:00",
                "endTimeZone", "America/Los_Angeles");
        // 17:00 JST = 08:00 UTC; 10:00 PDT = 17:00 UTC
        assertThat(b.get("durationMinutes").asLong()).isEqualTo(9 * 60);
        // The same local times without zones would read as an arrival before the departure.
        assertThat(outcome(create(owner, "title", "x", "category", "FLIGHT", "startDate", "2027-05-01", "startTime",
                "17:00", "endDate", "2027-05-01", "endTime", "10:00"))).isEqualTo("422 validation_failed");
    }

    @Test
    void withoutBothZonesNoDurationIsEverReturned() throws Exception {
        assertThat(created(owner, "title", "a", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "10:00",
                "endDate", "2027-05-01", "endTime", "12:00").get("durationMinutes").isNull()).isTrue();
        assertThat(created(owner, "title", "b", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "10:00",
                "startTimeZone", "Europe/Lisbon", "endDate", "2027-05-01", "endTime", "12:00")
                .get("durationMinutes").isNull()).isTrue();
        assertThat(created(owner, "title", "c", "category", "ACCOMMODATION", "startDate", "2027-05-01", "endDate",
                "2027-05-04").get("durationMinutes").isNull()).isTrue();
        assertThat(created(owner, "title", "d", "category", "FLIGHT", "startDate", "2027-05-01", "startTime", "10:00",
                "startTimeZone", "Europe/Lisbon", "endDate", "2027-05-01", "endTime", "10:00", "endTimeZone",
                "Europe/Lisbon").get("durationMinutes").asLong()).isZero();
    }

    @Test
    void thePatchChecksTheMergedStateForTimesZonesAndOrder() throws Exception {
        JsonNode flight = created(owner, "title", "F", "category", "FLIGHT", "origin", "LIS", "destination", "OPO",
                "startDate", "2027-03-28", "startTime", "00:30", "startTimeZone", "Europe/Lisbon");

        assertThat(errors(change(ana, flight, "startTime", "01:30"))).containsExactly("startTime:nonexistent_local_time");
        assertThat(errors(change(ana, flight, "startDate", "2027-10-31", "startTime", "01:30")))
                .containsExactly("startTime:ambiguous_local_time");
        assertThat(errors(change(ana, flight, "startTime", null))).containsExactly("startTimeZone:time_zone_requires_time");
        assertThat(errors(change(ana, flight, "startDate", null))).containsExactly("startTime:time_requires_date");
        assertThat(errors(change(ana, flight, "endDate", "2027-03-27"))).containsExactly("endDate:end_before_start");
        assertThat(errors(change(ana, flight, "startTimeZone", "+01:00"))).containsExactly("startTimeZone:invalid_time_zone");
        assertThat(stored(id(flight))).isEqualTo(flight);

        JsonNode dateOnly = json(change(ana, flight, "startTime", null, "startTimeZone", null));
        assertThat(dateOnly.get("startDate").asString()).isEqualTo("2027-03-28");
        assertThat(dateOnly.get("startTime").isNull()).isTrue();
        JsonNode ended = json(change(ana, dateOnly, "endDate", "2027-03-28", "endTime", "09:00", "endTimeZone",
                "Europe/Lisbon"));
        // only one side has a zone: the dates alone are compared, so no duration
        assertThat(ended.get("durationMinutes").isNull()).isTrue();
        // changing the end so that both are zoned and ordered by instant gives a duration
        JsonNode both = json(change(ana, ended, "startTime", "10:00", "startTimeZone", "Asia/Tokyo"));
        // 10:00 JST = 01:00 UTC; 09:00 in Lisbon on that day (after the change, UTC+1) = 08:00 UTC
        assertThat(both.get("durationMinutes").asLong()).isEqualTo(7 * 60);
    }

    @Test
    void aCategoryChangeNeverClearsDataSilently() throws Exception {
        JsonNode flight = created(owner, "title", "F", "category", "FLIGHT", "origin", "LIS", "destination", "OPO");

        assertThat(errors(change(ana, flight, "category", "RESTAURANT")))
                .containsExactlyInAnyOrder("origin:not_allowed_for_category", "destination:not_allowed_for_category");
        assertThat(errors(change(ana, flight, "category", "RESTAURANT", "origin", null)))
                .containsExactly("destination:not_allowed_for_category");
        assertThat(stored(id(flight)).get("category").asString()).isEqualTo("FLIGHT");
        assertThat(stored(id(flight)).get("origin").asString()).isEqualTo("LIS");

        ResultActions ok = change(ana, flight, "category", "RESTAURANT", "origin", null, "destination", null);
        assertThat(outcome(ok)).isEqualTo("200");
        assertThat(json(ok).get("origin").isNull()).isTrue();
        assertThat(json(ok).get("version").asInt()).isEqualTo(1);
        // to a category that allows them again, and a route may be added in the same request
        assertThat(outcome(change(ana, json(ok), "category", "TRAIN", "origin", "A"))).isEqualTo("200");
        // changing between route categories keeps the route
        JsonNode train = stored(id(flight));
        assertThat(json(change(ana, train, "category", "BUS")).get("origin").asString()).isEqualTo("A");
        // adding an origin to a category without one
        JsonNode meal = created(owner, "title", "M", "category", "RESTAURANT");
        assertThat(errors(change(ana, meal, "origin", "x"))).containsExactly("origin:not_allowed_for_category");
    }

    // ---- patch semantics

    @Test
    void anAbsentFieldIsUnchangedAnExplicitNullOrBlankClearsAndRequiredOnesRefuseNull() throws Exception {
        JsonNode b = created(owner, "title", "T", "category", "OTHER", "provider", "P", "confirmationRef", "R",
                "notes", "N", "url", "https://example.com/a", "locationName", "L", "address", "A", "startDate",
                "2027-05-01", "startTime", "10:00", "startTimeZone", "Europe/Lisbon");

        JsonNode renamed = json(change(ana, b, "title", "T2"));
        assertThat(renamed.get("title").asString()).isEqualTo("T2");
        for (String kept : List.of("provider", "confirmationRef", "notes", "url", "locationName", "address",
                "startDate", "startTime", "startTimeZone")) {
            assertThat(renamed.get(kept)).as(kept).isEqualTo(b.get(kept));
        }
        assertChangedOnce(b, renamed);

        JsonNode cleared = json(change(ana, renamed, "provider", null, "notes", "  ", "url", null, "confirmationRef",
                null, "startTimeZone", null, "startTime", null, "startDate", null));
        for (String gone : List.of("provider", "notes", "url", "confirmationRef", "startTimeZone", "startTime",
                "startDate")) {
            assertThat(cleared.get(gone).isNull()).as(gone).isTrue();
        }
        assertChangedOnce(renamed, cleared);
        assertThat(cleared.get("locationName").asString()).isEqualTo("L");
        assertThat(cleared.get("title").asString()).isEqualTo("T2");

        assertThat(errors(change(ana, cleared, "title", null))).containsExactly("title:must_not_be_null");
        assertThat(errors(change(ana, cleared, "category", null))).containsExactly("category:must_not_be_null");
        assertThat(errors(change(ana, cleared, "status", null))).containsExactly("status:must_not_be_null");
        assertThat(errors(send(ana, patch(base() + "/" + id(b)), obj("title", "x")))).containsExactly("version:invalid_version");
        assertThat(errors(send(ana, patch(base() + "/" + id(b)), obj("version", "1")))).containsExactly("version:invalid_version");
        assertThat(errors(send(ana, patch(base() + "/" + id(b)), obj("version", -1)))).containsExactly("version:invalid_version");
        assertThat(outcome(change(ana, cleared, "status", "CANCELLED"))).isEqualTo("200");
    }

    @Test
    void aChangeThatChangesNothingKeepsTheVersionAndTheTimestamp() throws Exception {
        JsonNode b = created(owner, "title", "T", "category", "FLIGHT", "origin", "A", "url", "https://example.com/a",
                "startDate", "2027-05-01");
        Object updatedAt = jdbc.queryForMap("SELECT updated_at FROM bookings WHERE id = ?", id(b)).get("updated_at");

        for (Object[] same : new Object[][] {{}, {"title", "T"}, {"title", " T "}, {"origin", "A", "provider", null},
            {"url", "HTTPS://EXAMPLE.com/a"}, {"startDate", "2027-05-01"}, {"category", "FLIGHT", "status", "PLANNED"}}) {
            ResultActions result = change(bob, b, same);
            assertThat(outcome(result)).isEqualTo("200");
            assertThat(asBooking(json(result))).isEqualTo(asBooking(b));
        }
        assertThat(jdbc.queryForMap("SELECT updated_at, version FROM bookings WHERE id = ?", id(b)))
                .containsEntry("updated_at", updatedAt).containsEntry("version", 0);

        // but a stale version is refused even then
        assertThat(outcome(change(bob, b, "title", "Changed"))).isEqualTo("200");
        assertThat(outcome(change(bob, b, "title", "T"))).isEqualTo("409 booking_changed");
        assertThat(outcome(change(bob, id(b), 0))).isEqualTo("409 booking_changed");
    }

    @Test
    void aStaleVersionIs409WithTheCurrentBookingAndNothingIsWritten() throws Exception {
        JsonNode b = created(owner, "title", "T", "category", "OTHER");
        assertThat(outcome(change(ana, b, "title", "By Ana"))).isEqualTo("200");

        ResultActions stale = change(bob, b, "title", "By Bob", "notes", "SECRET");
        assertThat(outcome(stale)).isEqualTo("409 booking_changed");
        JsonNode current = json(stale).get("current");
        assertThat(current.get("title").asString()).isEqualTo("By Ana");
        assertThat(current.get("version").asInt()).isEqualTo(1);
        assertThat(current.get("canDelete").asBoolean()).isFalse();
        assertThat(asBooking(stored(id(b)))).isEqualTo(asBooking(current));
        // a version from the future is stale too
        assertThat(outcome(change(bob, id(b), 7, "title", "x"))).isEqualTo("409 booking_changed");
        // and a missing booking is 404, whatever the version
        assertThat(outcome(change(bob, UUID.randomUUID(), 0, "title", "x"))).isEqualTo("404 booking_not_found");
    }

    // ---- links

    @Test
    void linksPointIntoTheOwnTripOnlyAndShowTheirTitlesNeverMoney() throws Exception {
        UUID mine = activity(trip, "Museum");
        UUID myExpense = expense(trip, "Museum tickets");
        UUID other = trip(owner);
        UUID foreignActivity = activity(other, "Foreign");
        UUID foreignExpense = expense(other, "Foreign expense");

        JsonNode b = created(ana, "title", "Tickets", "category", "ACTIVITY", "activityId", mine.toString(),
                "expenseId", myExpense.toString());
        assertThat(b.get("activity").get("id").asString()).isEqualTo(mine.toString());
        assertThat(b.get("activity").get("title").asString()).isEqualTo("Museum");
        assertThat(b.get("expense").get("title").asString()).isEqualTo("Museum tickets");
        assertThat(b.get("expenseDeleted").asBoolean()).isFalse();
        assertThat(b.toString()).doesNotContain("12345");
        List<String> expenseFields = new ArrayList<>();
        b.get("expense").propertyNames().forEach(expenseFields::add);
        assertThat(expenseFields).containsExactlyInAnyOrder("id", "title");
        assertThat(stored(id(b))).isEqualTo(b);

        assertThat(errors(change(ana, b, "activityId", foreignActivity.toString())))
                .containsExactly("activityId:activity_not_found");
        assertThat(errors(change(ana, b, "expenseId", foreignExpense.toString())))
                .containsExactly("expenseId:expense_not_found");
        assertThat(errors(create(ana, "title", "x", "category", "OTHER", "activityId", foreignActivity.toString())))
                .containsExactly("activityId:activity_not_found");
        assertThat(count()).isEqualTo(1);

        JsonNode unlinked = json(change(ana, b, "activityId", null));
        assertThat(unlinked.get("activity").isNull()).isTrue();
        assertChangedOnce(b, unlinked); // not bumped twice by the database trigger
        assertThat(unlinked.get("expense").get("id").asString()).isEqualTo(myExpense.toString());
        assertThat(json(change(ana, unlinked, "activityId", mine.toString())).get("activity").get("title").asString())
                .isEqualTo("Museum");
    }

    @Test
    void severalBookingsMayShareAnExpenseAndASoftDeletedExpenseIsNoLiveLinkButCanBeUnlinked() throws Exception {
        UUID expense = expense(trip, "Shared cost");
        JsonNode first = created(ana, "title", "One", "category", "FLIGHT", "expenseId", expense.toString());
        JsonNode second = created(bob, "title", "Two", "category", "FLIGHT", "expenseId", expense.toString());

        // through the real route, as the owner
        assertThat(outcome(send(owner, delete("/api/v1/trips/" + trip + "/expenses/" + expense), null))).isEqualTo("204");

        JsonNode afterFirst = stored(id(first));
        assertThat(afterFirst.get("expense").isNull()).isTrue();
        assertThat(afterFirst.get("expenseDeleted").asBoolean()).isTrue();
        assertThat(afterFirst.get("version").asInt()).as("the expense's deletion does not touch bookings").isZero();
        assertThat(stored(id(second)).get("expenseDeleted").asBoolean()).isTrue();

        // an edit that does not mention the link keeps it
        JsonNode edited = json(change(ana, afterFirst, "title", "One, edited"));
        assertThat(edited.get("expenseDeleted").asBoolean()).isTrue();
        // sending the same id again is "unchanged" too
        assertThat(outcome(change(ana, edited, "expenseId", expense.toString()))).isEqualTo("200");
        // a different, or new, link to a deleted expense is refused
        UUID other = expense(trip, "Other");
        softDelete(other);
        assertThat(errors(change(ana, edited, "expenseId", other.toString()))).containsExactly("expenseId:expense_deleted");
        assertThat(errors(create(ana, "title", "x", "category", "OTHER", "expenseId", other.toString())))
                .containsExactly("expenseId:expense_deleted");

        JsonNode unlinked = json(change(ana, edited, "expenseId", null));
        assertThat(unlinked.get("expenseDeleted").asBoolean()).isFalse();
        assertThat(unlinked.get("expense").isNull()).isTrue();
        assertThat(unlinked.get("version").asInt()).isEqualTo(2);
        assertThat(stored(id(second)).get("expenseDeleted").asBoolean()).isTrue();
    }

    @Test
    void deletingAnActivityUnlinksItAndAStaleEditCannotLinkItAgain() throws Exception {
        UUID museum = activity(trip, "Museum");
        JsonNode b = created(ana, "title", "Tickets", "category", "ACTIVITY", "activityId", museum.toString());

        assertThat(outcome(send(bob, delete("/api/v1/trips/" + trip + "/activities/" + museum), null))).isEqualTo("204");

        JsonNode now = stored(id(b));
        assertThat(now.get("activity").isNull()).isTrue();
        assertThat(now.get("version").asInt()).isEqualTo(1);
        assertThat(now.get("title").asString()).isEqualTo("Tickets");
        ResultActions stale = change(ana, id(b), 0, "title", "Edited", "activityId", museum.toString());
        assertThat(outcome(stale)).isEqualTo("409 booking_changed");
        assertThat(json(stale).get("current").get("activity").isNull()).isTrue();
        assertThat(errors(change(ana, now, "activityId", museum.toString()))).containsExactly("activityId:activity_not_found");
    }

    // ---- limits

    @Test
    void theLimitOfTwoHundredHoldsAndFreesUpWithADeletion() throws Exception {
        seedBookings(199, null, null);
        JsonNode last = created(owner, "title", "the 200th", "category", "OTHER");
        assertThat(outcome(create(owner, "title", "too many", "category", "OTHER"))).isEqualTo("409 booking_limit_reached");
        assertThat(count()).isEqualTo(200);
        // another trip is not affected
        UUID other = trip(owner);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM bookings WHERE trip_id = ?", Integer.class, other)).isZero();

        // an edit is never refused for the limit
        assertThat(outcome(change(owner, last, "title", "x"))).isEqualTo("200");
        assertThat(outcome(send(owner, delete(base() + "/" + id(last)), null))).isEqualTo("204");
        assertThat(outcome(create(owner, "title", "again", "category", "OTHER"))).isEqualTo("201");
    }

    // ---- concurrency: another transaction holds the trip lock until every request is seen waiting for it

    @SafeVarargs
    private List<String> whileHolding(Runnable change, Callable<String>... requests) throws Exception {
        var changed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(requests.length + 1);
        try {
            var holderPid = new java.util.concurrent.atomic.AtomicInteger();
            Future<?> holder = pool.submit(() -> tx.executeWithoutResult(status -> {
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                holderPid.set(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
                change.run();
                changed.countDown();
                await(release);
            }));
            assertThat(changed.await(30, TimeUnit.SECONDS)).isTrue();
            List<Future<String>> answers = new ArrayList<>();
            for (Callable<String> request : requests) {
                answers.add(pool.submit(request));
            }
            waitForLockWaiters(holderPid.get(), requests.length, answers);
            release.countDown();
            holder.get(30, TimeUnit.SECONDS);
            List<String> results = new ArrayList<>();
            for (Future<String> answer : answers) {
                results.add(answer.get(30, TimeUnit.SECONDS));
            }
            return results;
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(30, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * Waits until {@code howMany} backends are blocked by the holder, directly or queued behind another waiter that
     * is (the waiters of one row lock queue behind each other). Other sessions of the database do not count.
     */
    private void waitForLockWaiters(int holderPid, int howMany, List<Future<String>> answers) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (jdbc.queryForObject("WITH RECURSIVE blocked(pid) AS ("
                + "SELECT a.pid FROM pg_stat_activity a WHERE a.datname = current_database() "
                + "AND ? = ANY (pg_blocking_pids(a.pid)) "
                + "UNION SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY (pg_blocking_pids(a.pid)) "
                + "WHERE a.datname = current_database()) SELECT count(*) FROM blocked", Integer.class,
                holderPid) < howMany) {
            for (Future<String> answer : answers) {
                assertThat(answer.isDone()).as("a request did not wait for the lock").isFalse();
            }
            assertThat(System.nanoTime()).isLessThan(deadline);
            Thread.sleep(10);
        }
    }

    @Test
    void concurrentCreatesAtTheLimitLetExactlyOneThrough() throws Exception {
        seedBookings(199, null, null);
        List<Callable<String>> creates = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            UUID as = i % 2 == 0 ? ana : bob;
            String title = "c" + i;
            creates.add(() -> outcome(create(as, "title", title, "category", "OTHER")));
        }

        List<String> results = whileHolding(() -> { }, creates.toArray(new Callable[0]));

        assertThat(results).filteredOn("201"::equals).hasSize(1);
        assertThat(results).filteredOn("409 booking_limit_reached"::equals).hasSize(4);
        assertThat(count()).isEqualTo(200);
    }

    @Test
    void concurrentCreatesBelowTheLimitAllSucceed() throws Exception {
        List<Callable<String>> creates = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            String title = "c" + i;
            creates.add(() -> outcome(create(ana, "title", title, "category", "OTHER")));
        }
        assertThat(whileHolding(() -> { }, creates.toArray(new Callable[0]))).containsOnly("201");
        assertThat(count()).isEqualTo(4);
    }

    @Test
    void anEditWaitingBehindTheDeletionOfItsActivityGets409WithTheUnlinkedBooking() throws Exception {
        UUID museum = activity(trip, "Museum");
        JsonNode b = created(ana, "title", "Tickets", "category", "ACTIVITY", "activityId", museum.toString());
        JsonNode other = created(ana, "title", "Other", "category", "OTHER");

        List<String> results = whileHolding(() -> jdbc.update("DELETE FROM activities WHERE id = ?", museum),
                () -> outcome(change(bob, b, "title", "Edited")),
                () -> outcome(change(bob, other, "activityId", museum.toString())));

        assertThat(results).containsExactly("409 booking_changed", "422 validation_failed");
        JsonNode now = stored(id(b));
        assertThat(now.get("title").asString()).isEqualTo("Tickets");
        assertThat(now.get("activity").isNull()).isTrue();
        assertThat(now.get("version").asInt()).isEqualTo(1);
        assertThat(stored(id(other)).get("activity").isNull()).isTrue();
    }

    @Test
    void anEditAtTheRightVersionWaitingBehindTheDeletionOfItsActivityStillApplies() throws Exception {
        UUID museum = activity(trip, "Museum");
        JsonNode b = created(ana, "title", "Tickets", "category", "ACTIVITY", "activityId", museum.toString());
        UUID unrelated = activity(trip, "Unrelated");

        // the booking was not linked to the one that goes: nothing happens to it, the edit applies
        List<String> results = whileHolding(() -> jdbc.update("DELETE FROM activities WHERE id = ?", unrelated),
                () -> outcome(change(bob, b, "title", "Edited")));

        assertThat(results).containsExactly("200");
        assertThat(stored(id(b)).get("activity").get("title").asString()).isEqualTo("Museum");
    }

    @Test
    void anEditWaitingBehindTheSoftDeletionOfItsExpenseAppliesAndALinkToItIsRefused() throws Exception {
        UUID expense = expense(trip, "Tickets");
        JsonNode linked = created(ana, "title", "Tickets", "category", "ACTIVITY", "expenseId", expense.toString());
        JsonNode other = created(ana, "title", "Other", "category", "OTHER");

        List<String> results = whileHolding(() -> softDelete(expense),
                () -> outcome(change(bob, linked, "title", "Edited")),
                () -> outcome(change(bob, other, "expenseId", expense.toString())));

        assertThat(results).containsExactly("200", "422 validation_failed");
        JsonNode now = stored(id(linked));
        assertThat(now.get("title").asString()).isEqualTo("Edited");
        assertThat(now.get("expenseDeleted").asBoolean()).isTrue();
        assertThat(stored(id(other)).get("expenseDeleted").asBoolean()).isFalse();
        assertThat(stored(id(other)).get("version").asInt()).isZero();
    }

    @Test
    void aWriteWaitingBehindItsAuthorsRemovalOrTheTripsDeletionWritesNothing() throws Exception {
        JsonNode b = created(owner, "title", "T", "category", "OTHER");

        assertThat(whileHolding(
                () -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, ana),
                () -> outcome(create(ana, "title", "x", "category", "OTHER")),
                () -> outcome(change(ana, b, "title", "x")))).containsExactly("404", "404");
        assertThat(whileHolding(() -> jdbc.update("DELETE FROM trips WHERE id = ?", trip),
                () -> outcome(create(owner, "title", "x", "category", "OTHER")))).containsExactly("404");
        assertThat(count()).isZero();
    }

    @Test
    void aDeletionAndAnEditOfOneBookingLeaveNoGhost() throws Exception {
        JsonNode b = created(owner, "title", "T", "category", "OTHER");

        // whichever takes the lock first: the edit then applies and is deleted, or finds nothing; never a ghost
        List<String> results = whileHolding(() -> { }, () -> outcome(send(owner, delete(base() + "/" + id(b)), null)),
                () -> outcome(change(ana, b, "title", "x")));
        assertThat(results.get(0)).isEqualTo("204");
        assertThat(results.get(1)).isIn("200", "404 booking_not_found");
        assertThat(count()).isZero();
    }

    // ---- snapshot and statements

    @Test
    void theListTakesTheSameFewStatementsForOneBookingOrManyWithLinks() throws Exception {
        UUID museum = activity(trip, "Museum");
        UUID cost = expense(trip, "Cost");
        seedBookings(1, museum, cost);
        var statistics = entities.unwrap(SessionFactory.class).getStatistics();
        statistics.clear();
        assertThat(all(ana)).hasSize(1);
        long forOne = statistics.getPrepareStatementCount();

        seedBookings(60, museum, cost);
        statistics.clear();
        JsonNode many = all(ana);

        assertThat(many).hasSize(61);
        assertThat(many.get(0).get("activity").get("title").asString()).isEqualTo("Museum");
        assertThat(many.get(60).get("expense").get("title").asString()).isEqualTo("Cost");
        assertThat(statistics.getPrepareStatementCount()).isEqualTo(forOne).isBetween(1L, 6L);
    }

    // ---- authentication

    @Test
    void everyRouteNeedsAToken() throws Exception {
        UUID booking = id(created(owner, "title", "T", "category", "OTHER"));
        String one = base() + "/" + booking;
        for (var request : List.of(get(base()), post(base()).contentType(MediaType.APPLICATION_JSON).content("{}"),
                patch(one).contentType(MediaType.APPLICATION_JSON).content("{\"version\":0,\"title\":\"x\"}"),
                delete(one))) {
            assertThat(mockMvc.perform(request).andReturn().getResponse().getStatus()).isEqualTo(401);
        }
        assertThat(count()).isEqualTo(1);
        assertThat(stored(booking).get("title").asString()).isEqualTo("T");
    }

    // ---- money

    private UUID participant(UUID user) {
        jdbc.update("INSERT INTO trip_participants (id, trip_id, user_id) VALUES (gen_random_uuid(), ?, ?) "
                + "ON CONFLICT DO NOTHING", trip, user);
        return jdbc.queryForObject("SELECT id FROM trip_participants WHERE trip_id = ? AND user_id = ?", UUID.class,
                trip, user);
    }

    /** What the money routes answer: expenses, settlements, and the summary with balances, transfers, categories. */
    private List<JsonNode> money() throws Exception {
        return List.of(json(send(owner, get("/api/v1/trips/" + trip + "/finance"), null)),
                json(send(owner, get("/api/v1/trips/" + trip + "/expenses"), null)),
                json(send(owner, get("/api/v1/trips/" + trip + "/settlements"), null)));
    }

    @Test
    void bookingsNeverChangeBalancesSettlementsOrStatistics() throws Exception {
        UUID payer = participant(owner);
        UUID debtor = participant(ana);
        UUID shared = UUID.randomUUID();
        jdbc.update("WITH e AS (INSERT INTO expenses (id, trip_id, currency, description, category, amount_minor, "
                + "expense_date, payer_id, split_method, created_by, client_key, create_fingerprint) "
                + "VALUES (?, ?, 'EUR', 'Dinner', 'FOOD_AND_DRINK', 10000, date '2027-05-02', ?, 'EQUAL', ?, "
                + "gen_random_uuid(), repeat('0', 64)) RETURNING id) INSERT INTO expense_shares "
                + "SELECT id, ?, p, 5000 FROM e, unnest(ARRAY[?, ?]::uuid[]) p", shared, trip, payer, owner, trip, payer,
                debtor);
        jdbc.update("INSERT INTO settlements (trip_id, currency, from_participant_id, to_participant_id, amount_minor, "
                + "paid_on, created_by, client_key, create_fingerprint) VALUES (?, 'EUR', ?, ?, 1000, "
                + "date '2027-05-03', ?, gen_random_uuid(), repeat('0', 64))", trip, debtor, payer, owner);
        List<JsonNode> before = money();
        assertThat(before.get(0).toString()).contains("5000");
        assertThat(before.get(1).get("items")).hasSize(1);
        assertThat(before.get(2).get("items")).hasSize(1);

        JsonNode first = created(ana, "title", "Restaurant", "category", "RESTAURANT", "expenseId", shared.toString());
        assertThat(money()).as("created and linked").isEqualTo(before);
        JsonNode second = created(bob, "title", "Other", "category", "OTHER");
        JsonNode linked = json(change(bob, second, "expenseId", shared.toString()));
        assertThat(money()).as("linked later, two bookings on one expense").isEqualTo(before);
        JsonNode edited = json(change(ana, first, "title", "Edited", "status", "BOOKED"));
        assertThat(money()).as("edited").isEqualTo(before);
        assertThat(outcome(change(bob, linked, "expenseId", null))).isEqualTo("200");
        assertThat(money()).as("unlinked").isEqualTo(before);
        assertThat(outcome(send(ana, delete(base() + "/" + id(edited)), null))).isEqualTo("204");
        assertThat(money()).as("deleted").isEqualTo(before);
    }

    @Test
    void neitherTheJsonNorTheProjectionsOfABookingExposeAnAmountOrACurrency() throws Exception {
        UUID cost = expense(trip, "Cost");
        UUID museum = activity(trip, "Museum");
        JsonNode b = created(ana, "title", "T", "category", "ACTIVITY", "expenseId", cost.toString(), "activityId",
                museum.toString());
        List<String> found = new ArrayList<>();
        names(b, found);
        names(json(send(ana, get(base()), null)), found);
        names(json(change(ana, id(b), 5, "title", "x")).get("current"), found);
        assertThat(found).isNotEmpty().noneMatch(n -> n.toLowerCase().matches(".*(amount|currency|minor|price|cost|money|share|balance).*"));

        List<String> projected = new ArrayList<>();
        for (Class<?> type : List.of(BookingRepository.ActivityLink.class, BookingRepository.ExpenseLink.class,
                BookingResponses.Booking.class, BookingResponses.ExpenseSummary.class,
                BookingResponses.ActivitySummary.class)) {
            for (var method : type.getDeclaredMethods()) {
                projected.add(method.getName());
            }
            for (var component : type.isRecord() ? type.getRecordComponents() : new java.lang.reflect.RecordComponent[0]) {
                projected.add(component.getName());
            }
        }
        assertThat(projected).isNotEmpty().noneMatch(n -> n.toLowerCase().matches(".*(amount|currency|minor|price|cost|money|share|balance).*"));
    }

    // ---- privacy

    @Test
    void noSensitiveValueEverReachesTheLogsOrAProblemOnAnyPath() throws Exception {
        // Every event of every logger at its configured level, with the application at DEBUG as the dev profile has it.
        // (Forcing the root to DEBUG would also print Hibernate's own entity state, for every entity of the application.)
        ch.qos.logback.classic.Logger root = (ch.qos.logback.classic.Logger) LoggerFactory.getLogger("ROOT");
        ch.qos.logback.classic.Logger app = (ch.qos.logback.classic.Logger) LoggerFactory.getLogger("com.tripsync");
        Level before = app.getLevel();
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        root.addAppender(logs);
        app.setLevel(Level.DEBUG);
        Map<String, ResultActions> refusals = new LinkedHashMap<>();
        Map<String, String> bodies = new LinkedHashMap<>();
        JsonNode b;
        try {
            b = created(ana, "title", "SECRET-TITLE", "category", "FLIGHT", "provider", "SECRET-PROVIDER",
                    "confirmationRef", "SECRET-REF", "url", "https://secret-host.example.com/SECRET-PATH", "notes",
                    "SECRET-NOTES", "locationName", "SECRET-PLACE", "address", "SECRET-ADDRESS");
            refusals.put("bad title", create(ana, "title", "SECRET-TITLE\nSECOND", "category", "FLIGHT"));
            refusals.put("bad url", create(ana, "title", "ok", "category", "FLIGHT", "url",
                    "http://SECRET-HOST.example.com/SECRET-PATH"));
            refusals.put("long reference", create(ana, "title", "ok", "category", "FLIGHT", "confirmationRef",
                    "SECRET-REF" + "x".repeat(70)));
            refusals.put("bad notes", create(ana, "title", "ok", "category", "FLIGHT", "notes", "SECRET-NOTES\u0007"));
            refusals.put("bad provider", create(ana, "title", "ok", "category", "FLIGHT", "provider",
                    "SECRET-PROVIDER\u0007"));
            refusals.put("route on a meal", create(ana, "title", "ok", "category", "RESTAURANT", "origin",
                    "SECRET-ORIGIN"));
            refusals.put("bad date", create(ana, "title", "ok", "category", "FLIGHT", "startDate", "SECRET-DATE"));
            refusals.put("bad zone", create(ana, "title", "ok", "category", "FLIGHT", "startDate", "2027-05-01",
                    "startTime", "10:00", "startTimeZone", "SECRET/ZONE"));
            refusals.put("malformed", send(ana, post(base()), "{\"title\":\"SECRET-TITLE\",\"category\":"));
            refusals.put("stale", change(bob, id(b), 9, "title", "SECRET-OTHER", "notes", "SECRET-NOTES-2"));
            refusals.put("bad patch", change(bob, id(b), 0, "provider", "SECRET-PROVIDER\u0007"));
            refusals.put("outsider", send(outsider, post(base()), obj("title", "SECRET-TITLE", "category", "OTHER")));
            refusals.put("bad filter", send(bob, get(base() + "?category=NOPE"), null));
            refusals.put("missing", send(bob, delete(base() + "/" + UUID.randomUUID()), null));
            for (var refusal : refusals.entrySet()) {
                var response = refusal.getValue().andReturn().getResponse();
                assertThat(response.getStatus()).as(refusal.getKey()).isBetween(400, 422);
                bodies.put(refusal.getKey(), response.getContentAsString());
            }
        } finally {
            root.detachAppender(logs);
            app.setLevel(before);
        }

        assertThat(logs.list).allSatisfy(e -> {
            assertThat(e.getFormattedMessage()).doesNotContain("SECRET");
            if (e.getThrowableProxy() != null) {
                assertThat(e.getThrowableProxy().getMessage()).doesNotContain("SECRET");
            }
        });
        // A refusal never carries what was refused. Only the 409 shows the STORED booking, to a member; what the
        // refused request sent is not in it.
        assertThat(bodies).hasSize(14);
        bodies.forEach((name, body) -> {
            if (name.equals("stale")) {
                assertThat(body).contains("booking_changed").doesNotContain("SECRET-OTHER")
                        .doesNotContain("SECRET-NOTES-2");
            } else {
                assertThat(body).as(name).doesNotContain("SECRET");
            }
        });
    }
}
