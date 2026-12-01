package com.tripsync.checklist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mockingDetails;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.tripsync.testsupport.TestDatabase;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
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
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The checklist routes against the migrated database: access, rules, limits, concurrency and snapshots. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=6",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class ChecklistApiTest {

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
    @MockitoSpyBean
    ChecklistItemRepository itemRepository;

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
        join(ana);
        join(bob);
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

    private UUID trip(UUID by) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, by);
        return id;
    }

    private void join(UUID userId) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, userId);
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
        return "/api/v1/trips/" + trip + "/checklists";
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

    private static String quoted(Object value) {
        return value == null ? "null" : "\"" + value + "\"";
    }

    private static String ids(List<UUID> ids) {
        return "[" + String.join(",", ids.stream().map(ChecklistApiTest::quoted).toList()) + "]";
    }

    private JsonNode all(UUID as) throws Exception {
        return json(send(as, get(base()), null)).get("items");
    }

    private JsonNode created(UUID as, String title, String... items) throws Exception {
        String list = String.join(",", java.util.Arrays.stream(items).map(i -> "{\"title\":" + quoted(i) + "}").toList());
        ResultActions result = send(as, post(base()), "{\"title\":" + quoted(title) + ",\"items\":[" + list + "]}");
        assertThat(outcome(result)).isEqualTo("201");
        return json(result);
    }

    private static UUID id(JsonNode node) {
        return UUID.fromString(node.get("id").asString());
    }

    private ResultActions addItem(UUID as, UUID list, String title, UUID assignee) throws Exception {
        return send(as, post(base() + "/" + list + "/items"),
                "{\"title\":" + quoted(title) + ",\"assigneeUserId\":" + quoted(assignee) + "}");
    }

    private UUID item(UUID list, String title, UUID assignee) throws Exception {
        ResultActions result = addItem(owner, list, title, assignee);
        assertThat(outcome(result)).isEqualTo("201");
        return id(json(result));
    }

    private ResultActions change(UUID as, UUID list, UUID item, String body) throws Exception {
        return send(as, patch(base() + "/" + list + "/items/" + item), body);
    }

    private ResultActions complete(UUID as, UUID list, UUID item, boolean completed) throws Exception {
        return send(as, put(base() + "/" + list + "/items/" + item + "/completion"),
                "{\"completed\":" + completed + "}");
    }

    private ResultActions order(UUID as, UUID list, List<UUID> wanted) throws Exception {
        return send(as, put(base() + "/" + list + "/items/order"), "{\"itemIds\":" + ids(wanted) + "}");
    }

    private JsonNode storedItem(UUID item) throws Exception {
        for (JsonNode list : all(owner)) {
            for (JsonNode node : list.get("items")) {
                if (id(node).equals(item)) {
                    return node;
                }
            }
        }
        throw new AssertionError("no such item");
    }

    private static List<String> titles(JsonNode nodes) {
        List<String> titles = new ArrayList<>();
        nodes.forEach(n -> titles.add(n.get("title").asString()));
        return titles;
    }

    private int count(String table) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE trip_id = ?", Integer.class, trip);
    }

    // ---- access

    @Test
    void outsidersAndFormerMembersFindNoTripOnAnyRouteAndNothingIsReadOrWritten() throws Exception {
        UUID list = id(created(owner, "Packing", "Passport"));
        UUID item = id(all(owner).get(0).get("items").get(0));
        UUID former = user();
        join(former);
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, former);

        for (UUID stranger : List.of(outsider, former)) {
            String one = base() + "/" + list;
            String it = one + "/items/" + item;
            for (var request : List.of(get(base()), post(base()), patch(one), delete(one), put(base() + "/order"),
                    post(one + "/items"), patch(it), put(it + "/completion"), delete(it), put(one + "/items/order"))) {
                // A body that would be a 400 for a member: authorization comes first.
                ResultActions result = send(stranger, request, "nonsense");
                assertThat(outcome(result)).isEqualTo("404");
                assertThat(json(result).get("detail").asString()).isEqualTo("Trip not found.");
            }
        }
        assertThat(count("checklists")).isEqualTo(1);
        assertThat(count("checklist_items")).isEqualTo(1);
    }

    @Test
    void everyMemberChangesChecklistsButOnlyTheOwnerOrTheCreatorDeletesOne() throws Exception {
        UUID byAna = id(created(ana, "Ana's"));
        UUID byOwner = id(created(owner, "Owner's"));
        assertThat(all(ana).get(0).get("canDelete").asBoolean()).isTrue();
        assertThat(all(ana).get(1).get("canDelete").asBoolean()).isFalse();
        assertThat(all(bob).get(0).get("canDelete").asBoolean()).isFalse();
        assertThat(all(owner).get(0).get("canDelete").asBoolean()).isTrue();

        assertThat(outcome(send(bob, patch(base() + "/" + byOwner), "{\"version\":0,\"title\":\"Renamed\"}")))
                .isEqualTo("200");
        assertThat(outcome(addItem(bob, byOwner, "Anything", ana))).isEqualTo("201");
        assertThat(outcome(send(bob, delete(base() + "/" + byAna), null))).isEqualTo("403");
        assertThat(outcome(send(ana, delete(base() + "/" + byOwner), null))).isEqualTo("403");
        assertThat(outcome(send(ana, delete(base() + "/" + byAna), null))).isEqualTo("204");
        assertThat(outcome(send(owner, delete(base() + "/" + id(created(bob, "Bob's"))), null))).isEqualTo("204");
        assertThat(count("checklists")).isEqualTo(1);
    }

    @Test
    void anotherTripsAndUnknownIdsAreNotFoundAndBadOnesRefused() throws Exception {
        UUID list = id(created(owner, "Here", "One"));
        UUID item = id(all(owner).get(0).get("items").get(0));
        UUID second = id(created(owner, "Second"));
        UUID here = trip;
        trip = trip(owner);
        UUID foreign = id(created(owner, "There", "Other"));
        UUID foreignItem = id(all(owner).get(0).get("items").get(0));
        trip = here;

        for (UUID wrong : List.of(foreign, UUID.randomUUID())) {
            assertThat(outcome(send(owner, delete(base() + "/" + wrong), null))).isEqualTo("404 checklist_not_found");
            assertThat(outcome(addItem(owner, wrong, "x", null))).isEqualTo("404 checklist_not_found");
        }
        assertThat(outcome(send(owner, patch(base() + "/" + foreign), "{\"version\":0,\"title\":\"x\"}")))
                .isEqualTo("404 checklist_not_found");
        assertThat(outcome(change(owner, foreign, foreignItem, "{\"version\":0,\"title\":\"x\"}")))
                .isEqualTo("404 checklist_not_found");
        assertThat(outcome(complete(owner, foreign, foreignItem, true))).isEqualTo("404 checklist_not_found");
        assertThat(outcome(send(owner, delete(base() + "/" + foreign + "/items/" + foreignItem), null)))
                .isEqualTo("404 checklist_not_found");
        assertThat(outcome(order(owner, foreign, List.of(foreignItem)))).isEqualTo("404 checklist_not_found");
        assertThat(outcome(order(owner, list, List.of(foreignItem)))).isEqualTo("409 checklist_items_changed");
        assertThat(outcome(send(owner, put(base() + "/order"),
                "{\"checklistIds\":" + ids(List.of(list, foreign)) + "}"))).isEqualTo("409 checklists_changed");
        assertThat(outcome(complete(owner, list, foreignItem, true))).isEqualTo("404 checklist_item_not_found");
        assertThat(outcome(complete(owner, second, item, true))).as("an item of another list")
                .isEqualTo("404 checklist_item_not_found");
        assertThat(outcome(send(owner, delete(base() + "/" + second + "/items/" + item), null)))
                .isEqualTo("404 checklist_item_not_found");
        assertThat(outcome(send(owner, delete(base() + "/3-3-3-3-3"), null))).isEqualTo("400");
        assertThat(count("checklist_items")).isEqualTo(1);
    }

    // ---- creation, validation, limits

    @Test
    void aChecklistIsCreatedWithItsItemsInOrderOrNotAtAll() throws Exception {
        JsonNode made = created(ana, "  Packing  ", "Passport", "Charger");
        assertThat(made.get("title").asString()).isEqualTo("Packing");
        assertThat(made.get("version").asInt()).isZero();
        assertThat(made.get("canDelete").asBoolean()).isTrue();
        assertThat(titles(made.get("items"))).containsExactly("Passport", "Charger");
        assertThat(made.get("items").get(0).get("completed").asBoolean()).isFalse();
        assertThat(made.get("items").get(0).get("assigneeUserId").isNull()).isTrue();

        for (String body : List.of("{\"title\":\"x\",\"items\":[{\"title\":\"ok\"},{\"title\":\" \"}]}",
                "{\"title\":\"x\",\"items\":[\"ok\"]}", "{\"title\":\"x\",\"items\":{}}", "{\"title\":\"\"}",
                "{\"title\":\"" + "a".repeat(101) + "\"}",
                "{\"title\":\"x\",\"items\":[" + String.join(",", Collections.nCopies(51, "{\"title\":\"i\"}")) + "]}",
                "{\"title\":\"x\",\"title\":\"y\"}", "[]", "{\"title\":\"x\"}" + " ".repeat(33 * 1024))) {
            assertThat(outcome(send(owner, post(base()), body))).as(body.substring(0, Math.min(60, body.length())))
                    .isEqualTo("400");
        }
        assertThat(count("checklists")).isEqualTo(1);
        assertThat(count("checklist_items")).isEqualTo(2);
        UUID list = id(made);
        assertThat(outcome(addItem(owner, list, "a".repeat(201), null))).isEqualTo("400");
        assertThat(outcome(change(owner, list, id(made.get("items").get(0)), "{\"version\":0}"))).isEqualTo("400");
        assertThat(outcome(send(owner, put(base() + "/" + list + "/items/" + id(made.get("items").get(0))
                + "/completion"), "{\"completed\":\"true\"}"))).isEqualTo("400");
    }

    @Test
    void aFailureWhileTheItemsAreWrittenLeavesNoChecklistBehind() throws Exception {
        var saves = new java.util.concurrent.atomic.AtomicInteger();
        doAnswer(invocation -> {
            if (saves.incrementAndGet() == 2) {
                throw new IllegalStateException("injected");
            }
            return mockingDetails(itemRepository).getMockCreationSettings().getDefaultAnswer().answer(invocation);
        }).when(itemRepository).save(any());

        assertThat(outcome(send(owner, post(base()), "{\"title\":\"x\",\"items\":[{\"title\":\"a\"},"
                + "{\"title\":\"b\"}]}"))).isEqualTo("500");

        assertThat(saves.get()).isEqualTo(2);
        assertThat(count("checklists")).isZero();
        assertThat(count("checklist_items")).isZero();
    }

    @Test
    void theLargestAllowedInputIsAccepted() throws Exception {
        String[] fifty = Collections.nCopies(50, "i".repeat(200)).toArray(String[]::new);
        assertThat(created(owner, "t".repeat(100), fifty).get("items")).hasSize(50);
    }

    /** SQL for what an ownership transfer commits. */
    private void makeOwner(UUID next) {
        jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND role = 'OWNER'", trip);
        jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?", trip, next);
        jdbc.update("UPDATE trips SET owner_id = ? WHERE id = ?", next, trip);
    }

    @Test
    void theDeletionRuleFollowsOwnershipAndACreatorWhoComesBack() throws Exception {
        UUID byAna = id(created(ana, "Ana's"));
        UUID another = id(created(ana, "Another"));
        tx.executeWithoutResult(status -> makeOwner(bob));

        assertThat(outcome(send(owner, delete(base() + "/" + byAna), null))).as("no longer the owner")
                .isEqualTo("403");
        assertThat(outcome(send(bob, delete(base() + "/" + byAna), null))).as("the new owner").isEqualTo("204");
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, ana);
        assertThat(outcome(send(ana, delete(base() + "/" + another), null))).isEqualTo("404");
        join(ana);
        assertThat(outcome(send(ana, delete(base() + "/" + another), null))).as("a member again").isEqualTo("204");
        // The new owner's trip is cleaned up with the trips of whoever owns it.
        tx.executeWithoutResult(status -> makeOwner(owner));
    }

    @Test
    void checklistWritesAreSerialisedByTheTripLockToo() throws Exception {
        UUID list = id(created(ana, "List"));
        assertThat(whileHolding(() -> { },
                () -> outcome(send(owner, patch(base() + "/" + list), "{\"version\":0,\"title\":\"one\"}")),
                () -> outcome(send(bob, patch(base() + "/" + list), "{\"version\":0,\"title\":\"two\"}"))))
                .containsExactlyInAnyOrder("200", "409 checklist_changed");

        // The owner's deletion waits while ownership passes on.
        assertThat(whileHolding(() -> makeOwner(bob), () -> outcome(send(owner, delete(base() + "/" + list), null))))
                .containsExactly("403");
        tx.executeWithoutResult(status -> makeOwner(owner));

        assertThat(whileHolding(
                () -> jdbc.update("INSERT INTO checklists (trip_id, title, position, created_by) VALUES (?, 'n', 9, ?)",
                        trip, owner),
                () -> outcome(send(owner, put(base() + "/order"), "{\"checklistIds\":" + ids(List.of(list)) + "}"))))
                .containsExactly("409 checklists_changed");

        while (count("checklists") < 19) {
            created(owner, "n");
        }
        assertThat(whileHolding(() -> { }, () -> outcome(send(ana, post(base()), "{\"title\":\"a\"}")),
                () -> outcome(send(bob, post(base()), "{\"title\":\"b\"}"))))
                .containsExactlyInAnyOrder("201", "409 checklist_limit_reached");
        assertThat(count("checklists")).isEqualTo(20);
    }

    private void seedItems(UUID list, int howMany) {
        jdbc.update("INSERT INTO checklist_items (trip_id, checklist_id, title, position, created_by) "
                + "SELECT ?, ?, 'S', n, ? FROM generate_series(1, ?) n", trip, list, owner, howMany);
    }

    @Test
    void theLimitsOfChecklistsAndItemsHold() throws Exception {
        UUID full = id(created(owner, "Full"));
        seedItems(full, 99);
        assertThat(outcome(addItem(owner, full, "the hundredth", null))).isEqualTo("201");
        assertThat(outcome(addItem(owner, full, "too many", null))).isEqualTo("409 checklist_item_limit_reached");

        for (int i = 0; i < 4; i++) {
            seedItems(id(created(owner, "More " + i)), i == 3 ? 99 : 100);
        }
        // 499 in the trip.
        assertThat(outcome(send(owner, post(base()), "{\"title\":\"x\",\"items\":[{\"title\":\"a\"},{\"title\":\"b\"}]}")))
                .isEqualTo("409 checklist_item_limit_reached");
        UUID last = id(created(owner, "Last", "the 500th"));
        assertThat(outcome(addItem(owner, last, "too many", null))).isEqualTo("409 checklist_item_limit_reached");
        assertThat(count("checklist_items")).isEqualTo(500);

        while (count("checklists") < 20) {
            created(owner, "n");
        }
        assertThat(outcome(send(owner, post(base()), "{\"title\":\"21st\"}"))).isEqualTo("409 checklist_limit_reached");
    }

    // ---- versions, assignment, completion

    @Test
    void renamingAndEditingNeedTheCurrentVersionAndAnUnchangedWriteChangesNothing() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID item = item(list, "Item", null);

        assertThat(json(send(ana, patch(base() + "/" + list), "{\"version\":0,\"title\":\"List\"}")).get("version")
                .asInt()).isZero();
        assertThat(json(send(ana, patch(base() + "/" + list), "{\"version\":0,\"title\":\"Renamed\"}")).get("version")
                .asInt()).isEqualTo(1);
        assertThat(outcome(send(bob, patch(base() + "/" + list), "{\"version\":0,\"title\":\"Late\"}")))
                .isEqualTo("409 checklist_changed");

        assertThat(json(change(ana, list, item, "{\"version\":0,\"title\":\"Item\"}")).get("version").asInt()).isZero();
        assertThat(json(change(ana, list, item, "{\"version\":0,\"assigneeUserId\":" + quoted(bob) + "}"))
                .get("version").asInt()).isEqualTo(1);
        assertThat(outcome(change(bob, list, item, "{\"version\":0,\"title\":\"Late\"}")))
                .isEqualTo("409 checklist_item_changed");
        assertThat(outcome(change(bob, list, item, "{\"version\":0,\"title\":\"Item\"}")))
                .as("stale, even when it would change nothing").isEqualTo("409 checklist_item_changed");
        JsonNode renamed = json(change(bob, list, item, "{\"version\":1,\"title\":\"New\"}"));
        assertThat(renamed.get("assigneeUserId").asString()).as("kept when not sent").isEqualTo(bob.toString());
        JsonNode cleared = json(change(bob, list, item, "{\"version\":2,\"assigneeUserId\":null}"));
        assertThat(cleared.get("assigneeUserId").isNull()).isTrue();
        assertThat(cleared.get("version").asInt()).as("one step, not two").isEqualTo(3);
        assertThat(cleared.get("title").asString()).isEqualTo("New");
    }

    @Test
    void onlyCurrentMembersAreAssigned() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID item = item(list, "Item", null);
        UUID former = user();
        join(former);
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, former);
        for (UUID wrong : List.of(outsider, former, UUID.randomUUID())) {
            assertThat(outcome(addItem(owner, list, "x", wrong))).isEqualTo("409 assignee_not_member");
            assertThat(outcome(change(owner, list, item, "{\"version\":0,\"assigneeUserId\":" + quoted(wrong) + "}")))
                    .isEqualTo("409 assignee_not_member");
        }
        assertThat(count("checklist_items")).isEqualTo(1);
    }

    @Test
    void removalUnassignsAndAStaleEditCannotAssignAgainAfterRejoining() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID item = item(list, "Tickets", ana);
        complete(ana, list, item, true);

        assertThat(outcome(send(owner, delete("/api/v1/trips/" + trip + "/members/" + ana), null))).isEqualTo("204");

        JsonNode after = storedItem(item);
        assertThat(after.get("assigneeUserId").isNull()).isTrue();
        assertThat(after.get("version").asInt()).isEqualTo(1);
        assertThat(after.get("title").asString()).isEqualTo("Tickets");
        assertThat(after.get("completed").asBoolean()).isTrue();

        join(ana);
        assertThat(storedItem(item).get("assigneeUserId").isNull()).as("not restored").isTrue();
        assertThat(outcome(change(bob, list, item,
                "{\"version\":0,\"title\":\"Tickets\",\"assigneeUserId\":" + quoted(ana) + "}")))
                .isEqualTo("409 checklist_item_changed");
        assertThat(storedItem(item).get("assigneeUserId").isNull()).isTrue();
    }

    @Test
    void completionIsSetNotToggledAndLeavesTheContentVersionAlone() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID item = item(list, "Item", bob);

        JsonNode done = json(complete(ana, list, item, true));
        assertThat(done.get("completed").asBoolean()).isTrue();
        assertThat(done.get("version").asInt()).isZero();
        JsonNode again = json(complete(bob, list, item, true));
        assertThat(again.get("completedAt")).isEqualTo(done.get("completedAt"));
        assertThat(jdbc.queryForObject("SELECT completed_by FROM checklist_items WHERE id = ?", UUID.class, item))
                .as("who did it first").isEqualTo(ana);

        // An edit made from before the tick still applies, and keeps it.
        JsonNode edited = json(change(owner, list, item, "{\"version\":0,\"title\":\"Edited\"}"));
        assertThat(edited.get("completed").asBoolean()).isTrue();
        assertThat(edited.get("assigneeUserId").asString()).isEqualTo(bob.toString());

        JsonNode open = json(complete(bob, list, item, false));
        assertThat(open.get("completed").asBoolean()).isFalse();
        assertThat(open.get("completedAt").isNull()).isTrue();
        assertThat(open.get("title").asString()).isEqualTo("Edited");
        assertThat(open.get("version").asInt()).isEqualTo(1);
    }

    // ---- ordering

    @Test
    void reorderingNeedsExactlyTheCurrentSetAndMovesNothingButPositions() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID a = item(list, "a", null);
        UUID b = item(list, "b", bob);
        UUID c = item(list, "c", null);
        complete(owner, list, b, true);
        String allButPosition = "SELECT id, title, assignee_id, version, completed_at, completed_by, updated_at "
                + "FROM checklist_items WHERE trip_id = ? ORDER BY id";
        var before = jdbc.queryForList(allButPosition, trip);

        assertThat(outcome(order(ana, list, List.of(c, b, a)))).isEqualTo("204");
        assertThat(jdbc.queryForList(allButPosition, trip)).isEqualTo(before);
        assertThat(titles(all(owner).get(0).get("items"))).containsExactly("c", "b", "a");
        assertThat(storedItem(b).get("version").asInt()).isZero();
        assertThat(storedItem(b).get("completed").asBoolean()).isTrue();
        assertThat(outcome(change(owner, list, b, "{\"version\":0,\"title\":\"b2\"}"))).isEqualTo("200");

        for (List<UUID> wrong : List.of(List.of(a, b), List.of(a, b, c, UUID.randomUUID()),
                List.of(a, b, UUID.randomUUID()), List.<UUID>of())) {
            assertThat(outcome(order(owner, list, wrong))).isEqualTo("409 checklist_items_changed");
        }
        assertThat(outcome(order(owner, list, List.of(a, a, b)))).isEqualTo("400");
        assertThat(titles(all(owner).get(0).get("items"))).containsExactly("c", "b2", "a");
        item(list, "d", null);
        assertThat(titles(all(owner).get(0).get("items"))).containsExactly("c", "b2", "a", "d");

        UUID second = id(created(owner, "Second"));
        assertThat(outcome(send(bob, put(base() + "/order"), "{\"checklistIds\":" + ids(List.of(second, list)) + "}")))
                .isEqualTo("204");
        assertThat(titles(all(owner))).containsExactly("Second", "List");
        assertThat(all(owner).get(1).get("version").asInt()).isZero();
        assertThat(outcome(send(bob, put(base() + "/order"), "{\"checklistIds\":" + ids(List.of(list)) + "}")))
                .isEqualTo("409 checklists_changed");
    }

    // ---- concurrency: another transaction holds the trip lock until every request is seen waiting for it

    @SafeVarargs
    private List<String> whileHolding(Runnable change, Callable<String>... requests) throws Exception {
        var changed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(requests.length + 1);
        try {
            Future<?> holder = pool.submit(() -> tx.executeWithoutResult(status -> {
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                change.run();
                changed.countDown();
                await(release);
            }));
            assertThat(changed.await(30, TimeUnit.SECONDS)).isTrue();
            List<Future<String>> answers = new ArrayList<>();
            for (Callable<String> request : requests) {
                answers.add(pool.submit(request));
            }
            waitForLockWaiters(requests.length, answers);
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

    private void waitForLockWaiters(int howMany, List<Future<String>> answers) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                + "AND wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0", Integer.class) < howMany) {
            for (Future<String> answer : answers) {
                assertThat(answer.isDone()).as("a request did not wait for the lock").isFalse();
            }
            assertThat(System.nanoTime()).isLessThan(deadline);
            Thread.sleep(10);
        }
    }

    @Test
    void anAssignmentWaitingBehindADepartureIsRefused() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID item = item(list, "Item", null);

        assertThat(whileHolding(
                () -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, ana),
                () -> outcome(change(owner, list, item, "{\"version\":0,\"assigneeUserId\":" + quoted(ana) + "}")),
                () -> outcome(addItem(owner, list, "x", ana))))
                .containsExactly("409 assignee_not_member", "409 assignee_not_member");
        assertThat(count("checklist_items")).isEqualTo(1);
    }

    @Test
    void aRemovalWaitingBehindAnAssignmentUnassignsIt() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID item = item(list, "Item", null);
        var reached = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var once = new AtomicBoolean();
        // The assignment pauses inside its transaction, holding the trip lock, just before it writes.
        doAnswer(invocation -> {
            if (once.compareAndSet(false, true)) {
                reached.countDown();
                await(release);
            }
            return mockingDetails(itemRepository).getMockCreationSettings().getDefaultAnswer().answer(invocation);
        }).when(itemRepository).updateContent(any(), any(), any(), org.mockito.ArgumentMatchers.anyInt(), any(),
                any());
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<String> assignment = pool.submit(() -> outcome(
                    change(owner, list, item, "{\"version\":0,\"assigneeUserId\":" + quoted(ana) + "}")));
            await(reached);
            Future<String> removal = pool
                    .submit(() -> outcome(send(owner, delete("/api/v1/trips/" + trip + "/members/" + ana), null)));
            waitForLockWaiters(1, List.of(removal));
            release.countDown();

            assertThat(assignment.get(30, TimeUnit.SECONDS)).isEqualTo("200");
            assertThat(removal.get(30, TimeUnit.SECONDS)).isEqualTo("204");
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
        }
        JsonNode after = storedItem(item);
        assertThat(after.get("assigneeUserId").isNull()).isTrue();
        assertThat(after.get("version").asInt()).as("assigned, then unassigned").isEqualTo(2);
    }

    @Test
    void concurrentTicksEditsAndOrdersKeepEachOther() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID a = item(list, "a", null);
        UUID b = item(list, "b", null);

        assertThat(whileHolding(() -> { },
                () -> outcome(change(ana, list, a, "{\"version\":0,\"title\":\"edited\"}")),
                () -> outcome(complete(bob, list, a, true)), () -> outcome(order(owner, list, List.of(b, a)))))
                .containsExactly("200", "200", "204");

        assertThat(titles(all(owner).get(0).get("items"))).containsExactly("b", "edited");
        assertThat(storedItem(a).get("completed").asBoolean()).isTrue();
        assertThat(storedItem(a).get("version").asInt()).isEqualTo(1);
    }

    @Test
    void ofTwoEditsOfOneVersionOneWinsAndAnOrderThatMissedAnAdditionIsRefused() throws Exception {
        UUID list = id(created(owner, "List"));
        UUID a = item(list, "a", null);

        assertThat(whileHolding(() -> { }, () -> outcome(change(ana, list, a, "{\"version\":0,\"title\":\"one\"}")),
                () -> outcome(change(bob, list, a, "{\"version\":0,\"title\":\"two\"}"))))
                .containsExactlyInAnyOrder("200", "409 checklist_item_changed");

        assertThat(whileHolding(() -> seedItems(list, 1), () -> outcome(order(owner, list, List.of(a)))))
                .containsExactly("409 checklist_items_changed");
    }

    @Test
    void aWriteWaitingBehindItsAuthorsRemovalOrTheTripsDeletionWritesNothing() throws Exception {
        UUID list = id(created(owner, "List"));

        assertThat(whileHolding(
                () -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, ana),
                () -> outcome(addItem(ana, list, "x", null)))).containsExactly("404");
        assertThat(whileHolding(() -> jdbc.update("DELETE FROM trips WHERE id = ?", trip),
                () -> outcome(addItem(owner, list, "x", null)))).containsExactly("404");
    }

    @Test
    void aReadIsOfOneStateEvenWhenAnItemIsAddedWhileItIsBeingRead() throws Exception {
        UUID list = id(created(owner, "List", "a"));
        var once = new AtomicBoolean();
        // After the checklists have been read, before the items are.
        doAnswer(invocation -> {
            if (once.compareAndSet(false, true)) {
                Thread other = new Thread(() -> seedItems(list, 1));
                other.start();
                other.join(20_000);
                assertThat(count("checklist_items")).as("committed before the read goes on").isEqualTo(1);
            }
            return mockingDetails(itemRepository).getMockCreationSettings().getDefaultAnswer().answer(invocation);
        }).when(itemRepository).findByTrip(any());

        JsonNode during = all(owner);

        assertThat(once.get()).isTrue();
        assertThat(during.get(0).get("items")).hasSize(1);
        assertThat(all(owner).get(0).get("items")).hasSize(2);
    }
}
