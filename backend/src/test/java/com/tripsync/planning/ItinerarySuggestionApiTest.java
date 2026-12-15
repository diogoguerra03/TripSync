package com.tripsync.planning;

import static com.tripsync.planning.CandidateTestData.LAT;
import static com.tripsync.planning.CandidateTestData.LON;
import static com.tripsync.planning.CandidateTestData.match;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.ai.AiService;
import com.tripsync.places.CandidateProvider;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.places.CandidateProviderException;
import com.tripsync.snapshot.SnapshotFixtureAccess;
import com.tripsync.testsupport.TestDatabase;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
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
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * The suggestion route against the migrated database. Only the place provider is faked: membership, the trip's dates and
 * activities, the stored snapshot, the limits and the selection are the real ones. No model and no network.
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
        "tripsync.candidates.per-user-credits-per-day=8",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=3",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class ItinerarySuggestionApiTest {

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
    AiService ai;

    private final List<UUID> users = new ArrayList<>();
    private final List<Boolean> transactionOpen = new ArrayList<>();
    /** The places of each category request: this many, spread around the centre. */
    private volatile int placesPerRequest = 20;
    private volatile Runnable beforePlaces = () -> { };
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
        trip = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', ?, 'PT', date '2027-05-01', date '2027-05-04') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner, city);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
        when(provider.available()).thenReturn(true);
        when(provider.findDestination(any(), any(), any()))
                .thenAnswer(call -> List.of(match(city, "pt", "city", LAT, LON, .9)));
        when(provider.findPlaces(anyList(), anyDouble(), anyDouble(), anyInt(), anyInt(), any(Duration.class)))
                .thenAnswer(call -> {
                    transactionOpen.add(TransactionSynchronizationManager.isActualTransactionActive());
                    beforePlaces.run();
                    List<String> categories = call.getArgument(0);
                    String category = categories.get(0);
                    List<FoundPlace> found = new ArrayList<>();
                    for (int i = 0; i < placesPerRequest; i++) {
                        found.add(new FoundPlace("Lugar " + category + " " + i, LAT + (i % 5) * 0.004,
                                LON + (i / 5) * 0.004, category + "-" + i, CREDIT, List.of(category)));
                    }
                    return new PlacesAnswer(found, found.size());
                });
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        jdbc.update("DELETE FROM destination_snapshots WHERE destination_key LIKE 'cidade %'");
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

    private static String body(String dates, String pace, String interests) {
        return "{\"dates\":[" + dates + "],\"pace\":\"" + pace + "\",\"interests\":[" + interests + "]}";
    }

    private static final String ONE_DAY = body("\"2027-05-02\"", "relaxed", "\"food\"");

    private ResultActions suggest(UUID as, UUID tripId, String body) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + tripId + "/itinerary-suggestions")
                .contentType(MediaType.APPLICATION_JSON).content(body)
                .with(jwt().jwt(j -> j.subject(as.toString()).claim("email", as + "@example.com"))));
    }

    private static int status(ResultActions result) {
        return result.andReturn().getResponse().getStatus();
    }

    private static String text(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString();
    }

    private JsonNode ok(UUID as, String body) throws Exception {
        ResultActions result = suggest(as, trip, body);
        assertThat(status(result)).as(text(result)).isEqualTo(200);
        return JSON.readTree(text(result));
    }

    private static String withoutProposal(JsonNode answer) {
        ObjectNode copy = (ObjectNode) answer.deepCopy();
        assertThat(copy.remove("proposal").path("token").asString()).isNotBlank();
        return copy.toString();
    }

    private static List<String> names(JsonNode answer) {
        List<String> names = new ArrayList<>();
        answer.path("days").forEach(d -> d.path("suggestions").forEach(s -> names.add(s.path("name").asString())));
        return names;
    }

    private String stored() {
        return jdbc.queryForObject("SELECT concat_ws('|', (SELECT string_agg(a::text, ',' ORDER BY a.id) "
                + "FROM activities a WHERE a.trip_id = t.id), t::text) FROM trips t WHERE t.id = ?", String.class, trip);
    }

    private void providerNeverCalled() {
        verify(provider, never()).findDestination(any(), any(), any());
    }

    @Test
    void aMemberGetsDeterministicSuggestionsForTheChosenDaysAndNothingChanges() throws Exception {
        String before = stored();
        String request = body("\"2027-05-03\",\"2027-05-01\"", "balanced", "\"food\",\"landmarks\"");

        JsonNode answer = ok(member, request);

        assertThat(answer.path("origin").asString()).isEqualTo("DETERMINISTIC");
        assertThat(answer.path("pace").asString()).isEqualTo("balanced");
        assertThat(answer.path("days").valueStream().map(d -> d.path("date").asString()))
                .containsExactly("2027-05-01", "2027-05-03");
        answer.path("days").forEach(d -> assertThat(d.path("suggestions").size()).isEqualTo(3));
        assertThat(names(answer)).doesNotHaveDuplicates();
        assertThat(answer.path("days").valueStream().flatMap(d -> d.path("suggestions").valueStream())
                .map(s -> s.path("interest").asString())).contains("food", "landmarks");
        JsonNode first = answer.path("days").get(0).path("suggestions").get(0);
        assertThat(first.path("location").path("source").asString()).isEqualTo("GEOAPIFY");
        assertThat(first.path("location").path("attribution").asString()).isEqualTo(CREDIT);
        assertThat(first.path("location").path("placeId").asString()).isNotBlank();
        assertThat(first.path("partOfDay").asString()).isIn("MORNING", "AFTERNOON", "EVENING");
        assertThat(answer.path("landmarkCoverage").asString()).isEqualTo("LIMITED");
        assertThat(answer.path("landmarksMayBeIncomplete").asBoolean()).isTrue();
        assertThat(answer.path("fewerThanRequested").asBoolean()).isFalse();
        assertThat(transactionOpen).isNotEmpty().containsOnly(false);
        assertThat(stored()).isEqualTo(before);
        // The same request suggests the same, in a proposal of its own.
        assertThat(withoutProposal(ok(owner, request))).isEqualTo(withoutProposal(answer));
        // No model: the feature is off.
        assertThat(ai.available()).isFalse();
    }

    @Test
    void whatTheTripAlreadyHasIsNotSuggestedAndFewPlacesAreSaidToBeFew() throws Exception {
        placesPerRequest = 3;
        jdbc.update("INSERT INTO activities (id, trip_id, title, position, created_by, latitude, longitude, "
                        + "location_source, place_id, place_attribution) VALUES (?, ?, 'Dinner', 0, ?, ?, ?, "
                        + "'GEOAPIFY', 'catering.restaurant-0', 'c')", UUID.randomUUID(), trip, owner, LAT, LON);

        JsonNode answer = ok(member, body("\"2027-05-01\",\"2027-05-02\",\"2027-05-03\"", "intensive", "\"food\""));

        assertThat(names(answer)).containsExactlyInAnyOrder("Lugar catering.restaurant 1",
                "Lugar catering.restaurant 2");
        assertThat(answer.path("days").size()).isEqualTo(3);
        assertThat(answer.path("days").get(2).path("suggestions").size()).isZero();
        assertThat(answer.path("fewerThanRequested").asBoolean()).isTrue();
    }

    @Test
    void aDestinationWithNothingUsableAnswersWithEmptyDaysAndSaysWhichInterests() throws Exception {
        placesPerRequest = 0;

        JsonNode answer = ok(member, ONE_DAY);

        assertThat(names(answer)).isEmpty();
        assertThat(answer.path("proposal").isNull()).isTrue(); // nothing to apply
        assertThat(answer.path("interestsWithoutCandidates").valueStream().map(JsonNode::asString))
                .containsExactly("food");
        assertThat(answer.path("fewerThanRequested").asBoolean()).isTrue();
    }

    @Test
    void aStaleSnapshotIsUsedAndSaidToBeStaleWithItsOwnCreditAndLabels() throws Exception {
        SnapshotFixtureAccess.activate(dataSource, DestinationRules.key(city, "PT").orElseThrow(), LAT, LON, 20,
                Instant.now().minus(Duration.ofDays(60)));
        placesPerRequest = 0;

        JsonNode answer = ok(member,
                "{\"dates\":[\"2027-05-02\"],\"pace\":\"balanced\",\"interests\":[\"landmarks\"],\"language\":\"en\"}");

        assertThat(answer.path("landmarkCoverage").asString()).isEqualTo("STALE_SNAPSHOT");
        assertThat(answer.path("landmarksMayBeIncomplete").asBoolean()).isTrue();
        assertThat(names(answer)).hasSize(3).allMatch(name -> name.startsWith("Place "));
        JsonNode first = answer.path("days").get(0).path("suggestions").get(0);
        assertThat(first.path("location").path("source").asString()).isEqualTo("WIKIDATA");
        assertThat(first.path("location").path("attribution").asString()).isEqualTo("Wikidata (CC0 1.0)");
        assertThat(first.path("wikidataId").asString()).startsWith("Q")
                .isEqualTo(first.path("location").path("placeId").asString());
        assertThat(first.path("labels").path("pt").asString()).startsWith("Lugar ");
    }

    @Test
    void anOutsiderAndAMissingTripGetTheSameNotFoundAndNothingIsRequested() throws Exception {
        ResultActions stranger = suggest(outsider, trip, "not even json");
        UUID missing = UUID.randomUUID();
        ResultActions nothing = suggest(outsider, missing, ONE_DAY);

        assertThat(status(stranger)).isEqualTo(404);
        assertThat(status(nothing)).isEqualTo(404);
        assertThat(text(stranger).replace(trip.toString(), "ID"))
                .isEqualTo(text(nothing).replace(missing.toString(), "ID")).contains("Trip not found.");
        mockMvc.perform(post("/api/v1/trips/" + trip + "/itinerary-suggestions").content(ONE_DAY))
                .andExpect(result -> assertThat(result.getResponse().getStatus()).isEqualTo(401));
        providerNeverCalled();
    }

    @Test
    void anInvalidRequestIsRefusedBeforeAnythingIsRequested() throws Exception {
        List<String> invalid = List.of(
                "", "[]", "not json", "{}",
                body("", "relaxed", "\"food\""),
                body("\"2027-05-01\",\"2027-05-02\",\"2027-05-03\",\"2027-05-04\"", "relaxed", "\"food\""),
                body("\"2027-05-02\",\"2027-05-02\"", "relaxed", "\"food\""),
                body("\"2027-02-30\"", "relaxed", "\"food\""),
                body("\"2027-04-30\"", "relaxed", "\"food\""),
                body("\"2027-05-05\"", "relaxed", "\"food\""),
                body("20270502", "relaxed", "\"food\""),
                body("\"2027-05-02\"", "frantic", "\"food\""),
                body("\"2027-05-02\"", "RELAXED", "\"food\""),
                body("\"2027-05-02\"", "relaxed", ""),
                body("\"2027-05-02\"", "relaxed", "\"golf\""),
                body("\"2027-05-02\"", "relaxed", "\"food\",\"food\""),
                body("\"2027-05-02\"", "relaxed",
                        "\"food\",\"nature\",\"museums\",\"landmarks\",\"shopping\",\"nightlife\""),
                ONE_DAY.replace("}", ",\"language\":\"english\"}"),
                // Nothing about places or about who chooses can be sent.
                ONE_DAY.replace("}", ",\"useAi\":true}"),
                ONE_DAY.replace("}", ",\"candidates\":[{\"id\":\"x\",\"latitude\":1}]}"),
                ONE_DAY.replace("}", ",\"pace\":\"intensive\"}"),
                ONE_DAY + " ".repeat(1100));
        for (String request : invalid) {
            ResultActions result = suggest(member, trip, request);
            assertThat(status(result)).as(request.strip()).isEqualTo(400);
        }
        assertThat(status(suggest(member, trip, body("\"2027-05-05\"", "relaxed", "\"food\""))))
                .isEqualTo(400);
        providerNeverCalled();
    }

    @Test
    void theUsersCreditsLimitRepeatedRequests() throws Exception {
        UUID caller = member;
        int served = 0;
        ResultActions result = suggest(caller, trip, ONE_DAY);
        while (status(result) == 200 && served < 20) {
            served++;
            result = suggest(caller, trip, ONE_DAY);
        }

        assertThat(served).isBetween(1, 8);
        assertThat(status(result)).as(text(result)).isEqualTo(429);
        assertThat(text(result)).contains("suggestions_user_limit");
        assertThat(result.andReturn().getResponse().getHeader("Retry-After")).isNotBlank();
        // The limit is the user's: another member is served.
        ok(owner, ONE_DAY);
    }

    @Test
    void aSecondRequestOfTheSameUserWhileOneRunsIsRefused() throws Exception {
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        beforePlaces = () -> {
            entered.countDown();
            try {
                release.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                throw new IllegalStateException(e);
            }
        };
        CompletableFuture<Integer> first = CompletableFuture.supplyAsync(() -> {
            try {
                return status(suggest(member, trip, ONE_DAY));
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        try {
            assertThat(entered.await(10, TimeUnit.SECONDS)).isTrue();
            ResultActions second = suggest(member, trip, ONE_DAY);
            assertThat(status(second)).isEqualTo(503);
            assertThat(text(second)).contains("suggestions_busy");
            assertThat(second.andReturn().getResponse().getHeader("Retry-After")).isEqualTo("1");
        } finally {
            release.countDown();
        }
        assertThat(first.get(10, TimeUnit.SECONDS)).isEqualTo(200);
    }

    @Test
    void whatTheProviderOrTheDestinationCannotGiveHasItsOwnAnswer() throws Exception {
        when(provider.findDestination(any(), any(), any())).thenReturn(List.of());
        ResultActions unknown = suggest(member, trip, ONE_DAY);
        assertThat(status(unknown)).isEqualTo(422);
        assertThat(text(unknown)).contains("destination_not_found").doesNotContain(city);

        when(provider.findDestination(any(), any(), any()))
                .thenThrow(new CandidateProviderException(CandidateProviderException.Category.NETWORK));
        ResultActions failed = suggest(owner, trip, ONE_DAY);
        assertThat(status(failed)).isEqualTo(503);
        assertThat(text(failed)).contains("suggestions_provider_error");

        when(provider.available()).thenReturn(false);
        ResultActions off = suggest(owner, trip, ONE_DAY);
        assertThat(status(off)).isEqualTo(503);
        assertThat(text(off)).contains("suggestions_unavailable");
    }
}
