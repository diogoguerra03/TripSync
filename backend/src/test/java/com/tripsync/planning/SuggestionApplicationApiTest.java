package com.tripsync.planning;

import static com.tripsync.planning.CandidateTestData.LAT;
import static com.tripsync.planning.CandidateTestData.LON;
import static com.tripsync.planning.CandidateTestData.match;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.ai.AiService;
import com.tripsync.itinerary.PlaceSource;
import com.tripsync.places.CandidateProvider;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.UnaryOperator;
import javax.sql.DataSource;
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
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Applying suggestions against the migrated database. Only the place provider is faked. Proposals that no generation
 * would make (expired, with a twin of an existing place) are sealed with the application's own codec.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.routing.api-key=",
        "tripsync.ai.api-key=",
        "tripsync.candidates.enabled=true",
        "tripsync.candidates.api-key=dummy-candidates-key",
        "tripsync.suggestions.proposal-secret=",
        "tripsync.suggestions.proposal-ttl=30m",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=6",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class SuggestionApplicationApiTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final String CREDIT = "Synthetic credit";

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;
    @MockitoBean
    CandidateProvider provider;
    @Autowired
    MockMvc mockMvc;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    DataSource dataSource;
    @Autowired
    ProposalCodec codec;
    @Autowired
    AiService ai;

    private final List<UUID> users = new ArrayList<>();
    private UUID owner;
    private UUID member;
    private UUID outsider;
    private UUID trip;
    private String city;

    @BeforeEach
    void aTripWithAMember() {
        owner = user();
        member = user();
        outsider = user();
        city = "Cidade " + UUID.randomUUID().toString().substring(0, 8);
        trip = trip(owner);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
        when(provider.available()).thenReturn(true);
        when(provider.findDestination(any(), any(), any()))
                .thenAnswer(call -> List.of(match(city, "pt", "city", LAT, LON, .9)));
        when(provider.findPlaces(anyList(), anyDouble(), anyDouble(), anyInt(), anyInt(), any(Duration.class)))
                .thenAnswer(call -> {
                    List<String> categories = call.getArgument(0);
                    String category = categories.get(0);
                    List<FoundPlace> found = new ArrayList<>();
                    for (int i = 0; i < 20; i++) {
                        found.add(new FoundPlace("Lugar " + category + " " + i, LAT + (i % 5) * 0.004,
                                LON + (i / 5) * 0.004, category + "-" + i, CREDIT, List.of(category)));
                    }
                    return new PlacesAnswer(found, found.size());
                });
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
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        return id;
    }

    private UUID trip(UUID of) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', ?, 'PT', date '2027-05-01', date '2027-05-04') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, of, city);
        return id;
    }

    private UUID activity(String title, String date, String time, int position) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, start_time, position, created_by) "
                + "VALUES (?, ?, ?, CAST(? AS date), CAST(? AS time), ?, ?)", id, trip, title, date, time, position,
                owner);
        return id;
    }

    // ---- requests

    private record Answer(int status, String body) {
        JsonNode json() {
            return JSON.readTree(body);
        }

        String code() {
            return json().path("code").asString();
        }
    }

    private Answer call(UUID as, UUID tripId, String route, String body) {
        try {
            var response = mockMvc.perform(post("/api/v1/trips/" + tripId + "/" + route)
                    .contentType(MediaType.APPLICATION_JSON).content(body)
                    .with(jwt().jwt(j -> j.subject(as.toString()).claim("email", as + "@example.com"))))
                    .andReturn().getResponse();
            return new Answer(response.getStatus(), response.getContentAsString());
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Two days of three places for the member. */
    private JsonNode generate() {
        Answer answer = call(member, trip, "itinerary-suggestions",
                "{\"dates\":[\"2027-05-02\",\"2027-05-03\"],\"pace\":\"balanced\",\"interests\":[\"food\"]}");
        assertThat(answer.status()).as(answer.body()).isEqualTo(200);
        clearInvocations(provider);
        return answer.json();
    }

    private static String token(JsonNode generated) {
        return generated.path("proposal").path("token").asString();
    }

    private static String application(String token, UUID key, String... ids) {
        return "{\"proposalToken\":\"" + token + "\",\"suggestionIds\":["
                + String.join(",", java.util.Arrays.stream(ids).map(id -> "\"" + id + "\"").toList())
                + "],\"idempotencyKey\":\"" + key + "\"}";
    }

    private Answer apply(String token, UUID key, String... ids) {
        return call(member, trip, "itinerary-suggestion-applications", application(token, key, ids));
    }

    private static final String[] ALL = {"s1", "s2", "s3", "s4", "s5", "s6"};

    private String reseal(String token, UnaryOperator<Proposal> change) {
        return codec.seal(change.apply(codec.open(token).orElseThrow()));
    }

    private static Proposal expiring(Proposal p, Instant at) {
        return new Proposal(p.id(), p.userId(), p.tripId(), at, p.basis(), p.items());
    }

    private static Proposal.Item with(Proposal.Item i, String name, double latitude, String placeId,
            PlaceSource source, String wikidataId) {
        return new Proposal.Item(i.id(), i.date(), i.partOfDay(), i.interest(), i.subCategory(), name, i.labels(),
                latitude, i.longitude(), source, placeId, i.attribution(), wikidataId);
    }

    private static Proposal changingItem(Proposal p, int index, UnaryOperator<Proposal.Item> change) {
        List<Proposal.Item> items = new ArrayList<>(p.items());
        items.set(index, change.apply(items.get(index)));
        return new Proposal(p.id(), p.userId(), p.tripId(), p.expiresAt(), p.basis(), items);
    }

    private int activities() {
        return jdbc.queryForObject("SELECT count(*) FROM activities WHERE trip_id = ?", Integer.class, trip);
    }

    private int records() {
        return jdbc.queryForObject("SELECT count(*) FROM suggestion_applications WHERE trip_id = ?", Integer.class,
                trip);
    }

    private void refused(Answer answer, int status, String code) {
        assertThat(answer.status()).as(answer.body()).isEqualTo(status);
        assertThat(answer.code()).isEqualTo(code);
        assertThat(answer.body()).doesNotContain(city, "Lugar", CREDIT);
        assertThat(records()).isZero();
    }

    // ---- generation

    @Test
    void theProposalHasStableIdsAnExpiryAndABasisAndChangesNothing() {
        JsonNode answer = generate();

        assertThat(answer.path("days").valueStream().flatMap(d -> d.path("suggestions").valueStream())
                .map(s -> s.path("id").asString())).containsExactly(ALL);
        assertThat(Instant.parse(answer.path("proposal").path("expiresAt").asString()))
                .isBetween(Instant.now().plus(Duration.ofMinutes(29)), Instant.now().plus(Duration.ofMinutes(31)));
        assertThat(answer.path("proposal").path("itineraryBasis").asString()).matches("[0-9a-f]{64}");
        assertThat(activities()).isZero();
        assertThat(records()).isZero();
        assertThat(ai.available()).isFalse();
    }

    // ---- applying

    @Test
    void oneSuggestionBecomesAnUntimedPlannedActivityWithItsOwnPlaceAndCredit() {
        JsonNode generated = generate();
        JsonNode suggested = generated.path("days").get(1).path("suggestions").get(0);

        Answer answer = apply(token(generated), UUID.randomUUID(), suggested.path("id").asString());

        assertThat(answer.status()).as(answer.body()).isEqualTo(200);
        assertThat(answer.json().path("activities").size()).isEqualTo(1);
        var row = jdbc.queryForMap("SELECT * FROM activities WHERE id = ?::uuid",
                answer.json().path("activities").get(0).path("activityId").asString());
        assertThat(row.get("title")).isEqualTo(suggested.path("name").asString());
        assertThat(row.get("location_name")).isEqualTo(suggested.path("name").asString());
        assertThat(row.get("activity_date").toString()).isEqualTo("2027-05-03");
        assertThat(row.get("start_time")).isNull();
        assertThat(row.get("end_time")).isNull();
        assertThat(row.get("status")).isEqualTo("PLANNED");
        assertThat(row.get("category")).isEqualTo("FOOD_AND_DRINK");
        assertThat(row.get("location_source")).isEqualTo("GEOAPIFY");
        assertThat(row.get("place_id")).isEqualTo(suggested.path("location").path("placeId").asString());
        assertThat(row.get("place_attribution")).isEqualTo(CREDIT);
        assertThat(row.get("latitude")).isEqualTo(suggested.path("location").path("latitude").asDouble());
        assertThat(row.get("longitude")).isEqualTo(suggested.path("location").path("longitude").asDouble());
        assertThat(row.get("created_by")).isEqualTo(member);
        assertThat(row.get("version")).isEqualTo(0);
        verifyNoInteractions(provider);
    }

    @Test
    void allSuggestionsAreAppendedAfterWhatEachDayHasInPartOfDayOrderAndNothingElseChanges() {
        activity("Breakfast", "2027-05-02", "09:00", 0);
        activity("Walk", "2027-05-02", null, 0);
        activity("Nap", "2027-05-02", null, 5);
        activity("Someday", null, null, 0);
        String before = jdbc.queryForObject("SELECT string_agg(a::text, ',' ORDER BY a.id) FROM activities a "
                + "WHERE a.trip_id = ?", String.class, trip);
        List<UUID> existing = jdbc.queryForList("SELECT id FROM activities WHERE trip_id = ?", UUID.class, trip);
        JsonNode generated = generate();

        // Sent in any order.
        Answer answer = apply(token(generated), UUID.randomUUID(), "s6", "s5", "s4", "s3", "s2", "s1");

        assertThat(answer.status()).as(answer.body()).isEqualTo(200);
        assertThat(activities()).isEqualTo(10);
        for (int day = 0; day < 2; day++) {
            String date = generated.path("days").get(day).path("date").asString();
            List<String> expected = new ArrayList<>();
            // The generation lists a day by part of the day already.
            generated.path("days").get(day).path("suggestions").forEach(s -> expected.add(s.path("name").asString()));
            if (day == 0) {
                expected.addAll(0, List.of("Walk", "Nap"));
            }
            assertThat(jdbc.queryForList("SELECT title FROM activities WHERE trip_id = ? AND activity_date = "
                    + "?::date AND start_time IS NULL ORDER BY position, id", String.class, trip, date))
                    .containsExactlyElementsOf(expected);
        }
        assertThat(jdbc.queryForObject("SELECT string_agg(a::text, ',' ORDER BY a.id) FROM activities a "
                + "WHERE a.id = ANY (?)", String.class, (Object) existing.toArray(UUID[]::new))).isEqualTo(before);
    }

    // ---- idempotency

    @Test
    void anExactRetryGetsTheFirstAnswerAndCreatesNothingAgain() {
        String token = token(generate());
        UUID key = UUID.randomUUID();
        Answer first = apply(token, key, "s1", "s2");

        Answer retry = apply(token, key, "s2", "s1");

        assertThat(retry).isEqualTo(first);
        assertThat(activities()).isEqualTo(2);
        // Also once the activities are gone: the proposal stays used.
        jdbc.update("DELETE FROM activities WHERE trip_id = ?", trip);
        assertThat(apply(token, key, "s1", "s2")).isEqualTo(first);
        assertThat(activities()).isZero();
        assertThat(records()).isEqualTo(1);
        verifyNoInteractions(provider);
    }

    @Test
    void anExactRetryStillGetsItsAnswerAfterTheProposalExpired() throws Exception {
        String token = reseal(token(generate()), p -> expiring(p, Instant.now().plusSeconds(5)));
        UUID key = UUID.randomUUID();
        Answer first = apply(token, key, "s1");
        assertThat(first.status()).as(first.body()).isEqualTo(200);

        Thread.sleep(5100);

        assertThat(apply(token, key, "s1")).isEqualTo(first);
    }

    @Test
    void anotherSelectionUnderTheSameKeyAndAnotherKeyForTheSameProposalAreConflicts() {
        String token = token(generate());
        UUID key = UUID.randomUUID();
        assertThat(apply(token, key, "s1").status()).isEqualTo(200);

        Answer otherSelection = apply(token, key, "s1", "s2");
        Answer otherKey = apply(token, UUID.randomUUID(), "s2");

        assertThat(otherSelection.status()).isEqualTo(409);
        assertThat(otherSelection.code()).isEqualTo("idempotency_conflict");
        assertThat(apply("anything", key, "s1").code()).isEqualTo("idempotency_conflict");
        assertThat(otherKey.status()).isEqualTo(409);
        assertThat(otherKey.code()).isEqualTo("proposal_already_applied");
        assertThat(activities()).isEqualTo(1);
    }

    /** Both requests are held at the trip lock, then let go together. */
    private List<Answer> atOnce(String first, String second) throws Exception {
        List<CompletableFuture<Answer>> answers = new ArrayList<>();
        try (Connection lock = dataSource.getConnection()) {
            lock.setAutoCommit(false);
            try (var statement = lock.prepareStatement("SELECT 1 FROM trips WHERE id = ? FOR UPDATE")) {
                statement.setObject(1, trip);
                statement.executeQuery().close();
            }
            for (String body : List.of(first, second)) {
                answers.add(CompletableFuture.supplyAsync(
                        () -> call(member, trip, "itinerary-suggestion-applications", body)));
            }
            long end = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock'", Integer.class) < 2) {
                assertThat(System.nanoTime()).as("both wait for the trip").isLessThan(end);
                Thread.sleep(20);
            }
            lock.rollback();
        }
        return List.of(answers.get(0).get(20, TimeUnit.SECONDS), answers.get(1).get(20, TimeUnit.SECONDS));
    }

    @Test
    void theSameRequestTwiceAtOnceCreatesOnceAndBothGetTheSameAnswer() throws Exception {
        String body = application(token(generate()), UUID.randomUUID(), ALL);

        List<Answer> answers = atOnce(body, body);

        assertThat(answers.get(0).status()).as(answers.get(0).body()).isEqualTo(200);
        assertThat(answers.get(1)).isEqualTo(answers.get(0));
        assertThat(activities()).isEqualTo(6);
    }

    @Test
    void twoKeysForOneProposalAtOnceCreateOnce() throws Exception {
        String token = token(generate());

        List<Answer> answers = atOnce(application(token, UUID.randomUUID(), "s1"),
                application(token, UUID.randomUUID(), "s2"));

        assertThat(answers).extracting(Answer::status).containsExactlyInAnyOrder(200, 409);
        assertThat(answers.stream().filter(a -> a.status() == 409).findFirst().orElseThrow().code())
                .isEqualTo("proposal_already_applied");
        assertThat(activities()).isEqualTo(1);
    }

    // ---- authorization and integrity

    @Test
    void outsidersAndRemovedMembersSeeNoTripAndNobodyUsesAnotherUsersOrTripsProposal() throws Exception {
        String token = token(generate());
        UUID key = UUID.randomUUID();

        Answer stranger = call(outsider, trip, "itinerary-suggestion-applications", "not even json");
        UUID missing = UUID.randomUUID();
        Answer nothing = call(outsider, missing, "itinerary-suggestion-applications", application(token, key, "s1"));
        assertThat(stranger.status()).isEqualTo(404);
        assertThat(stranger.body().replace(trip.toString(), "ID"))
                .isEqualTo(nothing.body().replace(missing.toString(), "ID"));
        mockMvc.perform(post("/api/v1/trips/" + trip + "/itinerary-suggestion-applications")
                        .content(application(token, key, "s1")))
                .andExpect(result -> assertThat(result.getResponse().getStatus()).isEqualTo(401));

        // The owner is a member, but the proposal is the member's.
        refused(call(owner, trip, "itinerary-suggestion-applications", application(token, key, "s1")), 400,
                "invalid_proposal");
        UUID other = trip(member);
        refused(call(member, other, "itinerary-suggestion-applications", application(token, key, "s1")), 400,
                "invalid_proposal");

        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);
        assertThat(apply(token, key, "s1").status()).isEqualTo(404);
        assertThat(activities()).isZero();
    }

    @Test
    void anExpiredAChangedAndAnInventedProposalAreRefused() {
        String token = token(generate());
        char[] changed = token.toCharArray();
        changed[changed.length / 2] = changed[changed.length / 2] == 'A' ? 'B' : 'A';

        refused(apply(reseal(token, p -> expiring(p, Instant.now().minusSeconds(1))), UUID.randomUUID(), "s1"), 410,
                "proposal_expired");
        refused(apply(new String(changed), UUID.randomUUID(), "s1"), 400, "invalid_proposal");
        refused(apply("nonsense", UUID.randomUUID(), "s1"), 400, "invalid_proposal");
        assertThat(activities()).isZero();
    }

    @Test
    void aTokenThatIsNotThisMembersForThisTripIsRefusedWithoutWaitingForTheTripLock() throws Exception {
        String foreign = reseal(token(generate()), p -> new Proposal(p.id(), outsider, p.tripId(), p.expiresAt(),
                p.basis(), p.items()));
        try (Connection holder = dataSource.getConnection()) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("SELECT id FROM trips WHERE id = ? FOR UPDATE")) {
                lock.setObject(1, trip);
                lock.executeQuery();
                // Someone else's writes to the trip are in progress: a request that cannot apply must not queue behind
                // them, and must not hold the others up in its turn.
                CompletableFuture<Answer> refusal = CompletableFuture.supplyAsync(() ->
                        apply(foreign, UUID.randomUUID(), "s1"));
                CompletableFuture<Answer> garbage = CompletableFuture.supplyAsync(() ->
                        apply("nonsense", UUID.randomUUID(), "s1"));
                assertThat(refusal.get(5, TimeUnit.SECONDS).code()).isEqualTo("invalid_proposal");
                assertThat(garbage.get(5, TimeUnit.SECONDS).code()).isEqualTo("invalid_proposal");
            } finally {
                holder.rollback();
            }
        }
        assertThat(activities()).isZero();
    }

    @Test
    void emptyRepeatedUnknownAndForeignFieldsAreRefused() {
        String token = token(generate());
        String valid = application(token, UUID.randomUUID(), "s1");
        List<String> invalid = List.of(
                "", "[]", "{}",
                application(token, UUID.randomUUID()),
                application(token, UUID.randomUUID(), "s1", "s1"),
                application(token, UUID.randomUUID(), "s7"),
                application(token, UUID.randomUUID(), "s1", "S2"),
                application("", UUID.randomUUID(), "s1"),
                valid.replaceAll("\"idempotencyKey\":\"[^\"]*\"", "\"idempotencyKey\":\"abc\""),
                valid.replace("\"s1\"", "1"),
                valid.replace("\"s1\"", "\"s1,s2\""),
                // Nothing about a place can be sent.
                valid.replace("{\"proposalToken\"", "{\"latitude\":1,\"proposalToken\""),
                valid.replace("{\"proposalToken\"", "{\"category\":\"OTHER\",\"proposalToken\""),
                valid + " ".repeat(SuggestionApplicationRequest.MAX_BODY_BYTES));
        for (String body : invalid) {
            Answer answer = call(member, trip, "itinerary-suggestion-applications", body);
            assertThat(answer.status()).as(answer.body()).isEqualTo(400);
        }
        assertThat(activities()).isZero();
        assertThat(records()).isZero();
    }

    // ---- the trip as it was

    @Test
    void anyAddedEditedOrRemovedActivityAndAnyChangeOfDatesOrDestinationRefuses() {
        UUID existing = activity("Museum", "2027-05-04", null, 0);
        String token = token(generate());

        jdbc.update("UPDATE activities SET version = version + 1, title = 'Museum 2' WHERE id = ?", existing);
        refused(apply(token, UUID.randomUUID(), "s1"), 409, "itinerary_changed");

        token = token(generate());
        UUID added = activity("New", null, null, 0);
        refused(apply(token, UUID.randomUUID(), "s1"), 409, "itinerary_changed");

        token = token(generate());
        jdbc.update("DELETE FROM activities WHERE id = ?", added);
        refused(apply(token, UUID.randomUUID(), "s1"), 409, "itinerary_changed");

        token = token(generate());
        jdbc.update("UPDATE trips SET end_date = date '2027-05-02' WHERE id = ?", trip);
        refused(apply(token, UUID.randomUUID(), "s4"), 409, "itinerary_changed");
        jdbc.update("UPDATE trips SET end_date = date '2027-05-04' WHERE id = ?", trip);

        token = token(generate());
        jdbc.update("UPDATE trips SET destination_city = ? WHERE id = ?", city + " Norte", trip);
        refused(apply(token, UUID.randomUUID(), "s1"), 409, "itinerary_changed");
        assertThat(activities()).isEqualTo(1);
    }

    @Test
    void aReorderedDayStillTakesTheSuggestions() {
        UUID first = activity("A", "2027-05-02", null, 0);
        activity("B", "2027-05-02", null, 1);
        String token = token(generate());
        jdbc.update("UPDATE activities SET position = 2 WHERE id = ?", first);

        assertThat(apply(token, UUID.randomUUID(), "s1").status()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT max(position) FROM activities WHERE trip_id = ? "
                + "AND title LIKE 'Lugar%'", Integer.class, trip)).isEqualTo(3);
    }

    // ---- duplicates

    @Test
    void aPlaceTheTripHasMeanwhileIsRefusedAsADuplicate() {
        JsonNode generated = generate();
        JsonNode suggested = generated.path("days").get(0).path("suggestions").get(0);
        jdbc.update("INSERT INTO activities (id, trip_id, title, position, created_by, latitude, longitude, "
                        + "location_source, place_id, place_attribution) VALUES (?, ?, 'Dinner', 0, ?, 0, 0, "
                        + "'GEOAPIFY', ?, 'c')", UUID.randomUUID(), trip, owner,
                suggested.path("location").path("placeId").asString());

        refused(apply(token(generated), UUID.randomUUID(), "s1"), 409, "duplicate_place");
        // A selection without it is out of date, not a duplicate.
        refused(apply(token(generated), UUID.randomUUID(), "s2"), 409, "itinerary_changed");
    }

    @Test
    void theSamePlaceFromAnotherProviderIsRecognisedByItsItemAndByItsNameWhereItIs() {
        // The trip has a Wikidata place under another name and far from where the other provider puts it.
        jdbc.update("INSERT INTO activities (id, trip_id, title, position, created_by, latitude, longitude, "
                + "location_source, place_id, place_attribution) VALUES (?, ?, 'Outro nome', 0, ?, 0, 0, "
                + "'WIKIDATA', 'Q4242', 'Wikidata (CC0 1.0)')", UUID.randomUUID(), trip, owner);
        activity("Casa do Mar", null, null, 1);
        String token = token(generate());

        String byItem = reseal(token, p -> changingItem(p, 0,
                i -> with(i, i.name(), i.latitude(), i.placeId(), PlaceSource.GEOAPIFY, "Q4242")));
        String byName = reseal(token, p -> changingItem(p, 0,
                i -> with(i, "Casa do Mar", i.latitude(), "elsewhere", PlaceSource.GEOAPIFY, null)));

        refused(apply(byItem, UUID.randomUUID(), "s1"), 409, "duplicate_place");
        refused(apply(byName, UUID.randomUUID(), "s1"), 409, "duplicate_place");
    }

    @Test
    void twoSelectedSuggestionsOfOnePlaceAreRefused() {
        String token = reseal(token(generate()), p -> changingItem(p, 1, i -> with(i, "Outro",
                i.latitude(), p.items().get(0).placeId(), PlaceSource.GEOAPIFY, null)));

        refused(apply(token, UUID.randomUUID(), "s1", "s2"), 409, "duplicate_place");
        assertThat(activities()).isZero();
    }

    // ---- limits, atomicity, storage

    @Test
    void theTripsActivityLimitRefusesTheWholeSelection() {
        jdbc.update("INSERT INTO activities (id, trip_id, title, position, created_by) "
                + "SELECT gen_random_uuid(), ?, 'A' || n, n, ? FROM generate_series(1, 499) n", trip, owner);
        String token = token(generate());

        refused(apply(token, UUID.randomUUID(), "s1", "s2"), 409, "activity_limit_reached");
        assertThat(activities()).isEqualTo(499);

        assertThat(apply(token, UUID.randomUUID(), "s1").status()).isEqualTo(200);
        assertThat(activities()).isEqualTo(500);
    }

    @Test
    void aFailureAfterTheActivitiesWereWrittenLeavesNothingAndTheSameRequestCanBeRetried() {
        String token = token(generate());
        UUID key = UUID.randomUUID();
        jdbc.execute("CREATE FUNCTION refuse_application() RETURNS trigger LANGUAGE plpgsql AS "
                + "$$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$");
        try {
            jdbc.execute("CREATE TRIGGER refuse_application BEFORE INSERT ON suggestion_applications "
                    + "FOR EACH ROW EXECUTE FUNCTION refuse_application()");

            Answer failed = apply(token, key, ALL);

            assertThat(failed.status()).isEqualTo(500);
            assertThat(activities()).isZero();
            assertThat(records()).isZero();
        } finally {
            jdbc.execute("DROP FUNCTION refuse_application() CASCADE");
        }
        assertThat(apply(token, key, ALL).status()).isEqualTo(200);
        assertThat(activities()).isEqualTo(6);
    }

    @Test
    void onlyIdsAndAHashAreStoredOldRecordsGoAndADeletedTripTakesThemAll() {
        UUID old = UUID.randomUUID();
        UUID recent = UUID.randomUUID();
        for (UUID id : List.of(old, recent)) {
            jdbc.update("INSERT INTO suggestion_applications (proposal_id, trip_id, user_id, idempotency_key, "
                    + "request_hash, activity_ids, applied_at) VALUES (?, ?, ?, ?, 'h', 'a', "
                    + "clock_timestamp() - make_interval(days => ?))", id, trip, owner, UUID.randomUUID(),
                    id.equals(old) ? 8 : 6);
        }
        JsonNode generated = generate();
        assertThat(records()).isEqualTo(2);

        assertThat(apply(token(generated), UUID.randomUUID(), "s1").status()).isEqualTo(200);

        assertThat(jdbc.queryForList("SELECT proposal_id FROM suggestion_applications WHERE trip_id = ?",
                UUID.class, trip)).hasSize(2).contains(recent).doesNotContain(old);
        assertThat(jdbc.queryForObject("SELECT string_agg(s::text, ',') FROM suggestion_applications s "
                + "WHERE trip_id = ?", String.class, trip)).doesNotContain("Lugar", CREDIT, "catering");
        jdbc.update("DELETE FROM trips WHERE id = ?", trip);
        assertThat(records()).isZero();
    }
}
