package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.tripsync.testsupport.TestDatabase;
import jakarta.persistence.EntityManagerFactory;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/** The expense and finance routes: what they answer, who may, and what stays stored. */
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
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class ExpenseApiTest extends ExpenseApiSupport {

    @Autowired
    EntityManagerFactory entities;

    private static final String TRIP_NOT_FOUND = "Trip not found.";

    private static List<String> strings(JsonNode array, String field) {
        List<String> values = new ArrayList<>();
        array.forEach(node -> values.add(node.get(field).isNull() ? null : node.get(field).asString()));
        return values;
    }

    private JsonNode person(JsonNode summary, UUID userId) {
        for (JsonNode node : summary.get("participants")) {
            if (node.get("userId").asString().equals(userId.toString())) {
                return node;
            }
        }
        throw new AssertionError("not in the summary");
    }

    private long balance(JsonNode summary, UUID userId) {
        return person(summary, userId).get("balanceMinor").asLong();
    }

    private List<Map<String, Object>> records() {
        List<Map<String, Object>> rows = new ArrayList<>();
        rows.addAll(jdbc.queryForList("SELECT * FROM trip_participants WHERE trip_id = ? ORDER BY id", trip));
        rows.addAll(jdbc.queryForList("SELECT * FROM expenses WHERE trip_id = ? ORDER BY id", trip));
        rows.addAll(jdbc.queryForList(
                "SELECT * FROM expense_shares WHERE trip_id = ? ORDER BY expense_id, participant_id", trip));
        return rows;
    }

    // ---- access

    @Test
    void outsidersAndFormerMembersFindNoTripOnAnyRouteAndNothingIsReadOrWritten() throws Exception {
        UUID id = created(ana, expense(100, ana, ana, bob));
        leaveSql(bob);
        var before = records();
        for (UUID stranger : List.of(outsider, bob)) {
            for (ResultActions result : List.of(summaryCall(stranger), list(stranger), prepareCall(stranger),
                    settings(stranger, "USD", null), create(stranger, expense(5, ana, ana)),
                    replace(stranger, id, 0, expense(5, ana, ana)), remove(stranger, id),
                    send(stranger, post(base() + "/expenses"), "not json"),
                    send(stranger, put(base() + "/finance/settings"), "{"))) {
                assertThat(statusOf(result)).isEqualTo(404);
                assertThat(json(result).get("detail").asString()).isEqualTo(TRIP_NOT_FOUND);
            }
        }
        assertThat(records()).isEqualTo(before);
        assertThat(statusOf(send(owner, get("/api/v1/trips/" + UUID.randomUUID() + "/finance")))).isEqualTo(404);
        assertThat(statusOf(send(owner, get("/api/v1/trips/1-2-3-4-5/expenses")))).isEqualTo(400);
        assertThat(statusOf(send(owner, delete(base() + "/expenses/nope")))).isEqualTo(400);
    }

    @Test
    void everyMemberReadsAndAddsWhileOnlyTheCreatorAndTheOwnerChangeAnExpense() throws Exception {
        UUID byAna = created(ana, expense(100, bob, bob)); // she records what somebody else paid
        var changed = expense(120, bob, bob);

        assertThat(statusOf(replace(bob, byAna, 0, changed))).isEqualTo(403);
        assertThat(statusOf(remove(bob, byAna))).isEqualTo(403);
        assertThat(strings(json(list(bob)).get("items"), "canEdit")).containsExactly("false");
        assertThat(strings(json(list(bob)).get("items"), "canDelete")).containsExactly("false");
        assertThat(strings(json(list(ana)).get("items"), "canEdit")).containsExactly("true");
        assertThat(strings(json(list(owner)).get("items"), "canDelete")).containsExactly("true");
        assertThat(statusOf(replace(ana, byAna, 0, changed))).isEqualTo(200);
        assertThat(statusOf(replace(owner, byAna, 1, expense(130, bob, bob)))).isEqualTo(200);
        assertThat(row(byAna).get("created_by")).isEqualTo(ana);
        assertThat(statusOf(settings(ana, "EUR", 5L))).isEqualTo(403);
        assertThat(statusOf(send(ana, put(base() + "/finance/settings"), "nonsense")))
                .as("refused before the body").isEqualTo(403);
        assertThat(statusOf(remove(owner, byAna))).isEqualTo(204);
    }

    @Test
    void anOwnershipTransferMovesThePermissionsAndTouchesNoRecord() throws Exception {
        UUID byBob = created(bob, expense(100, bob, bob));
        var before = records();

        assertThat(statusOf(send(owner, post(base() + "/ownership"), "{\"userId\":\"" + ana + "\"}")))
                .isEqualTo(204);

        assertThat(records()).isEqualTo(before);
        assertThat(statusOf(replace(owner, byBob, 0, expense(5, bob, bob)))).isEqualTo(403);
        assertThat(statusOf(settings(owner, "EUR", 5L))).isEqualTo(403);
        assertThat(statusOf(settings(ana, "EUR", 5L))).isEqualTo(200);
        assertThat(statusOf(replace(ana, byBob, 0, expense(5, bob, bob)))).isEqualTo(200);
    }

    // ---- preparation

    @Test
    void preparingIsIdempotentAndARejoiningMemberGetsTheirIdentityBack() throws Exception {
        UUID late = user("Late");
        join(trip, late);
        JsonNode unprepared = person(summary(owner), late);
        assertThat(unprepared.get("participantId").isNull()).isTrue();
        assertThat(unprepared.get("currentMember").asBoolean()).isTrue();
        assertThat(unprepared.get("balanceMinor").asLong()).isZero();
        list(owner);
        assertThat(count("trip_participants WHERE trip_id = ?")).as("reading creates nothing").isEqualTo(3);

        JsonNode first = prepare(bob);
        assertThat(prepare(ana)).isEqualTo(first);
        assertThat(strings(first.get("items"), "displayName")).containsExactly("Olga", "Ana", "Bob", "Late");
        assertThat(strings(first.get("items"), "role")).containsExactly("OWNER", "MEMBER", "MEMBER", "MEMBER");
        assertThat(strings(first.get("items"), "participantId")).doesNotContainNull().doesNotHaveDuplicates()
                .contains(ids.get(owner).toString(), ids.get(ana).toString(), ids.get(bob).toString());

        leaveSql(bob);
        assertThat(strings(prepare(owner).get("items"), "userId")).doesNotContain(bob.toString());
        join(trip, bob);
        assertThat(strings(prepare(bob).get("items"), "participantId")).contains(ids.get(bob).toString());
        assertThat(count("trip_participants WHERE trip_id = ?")).isEqualTo(4);
        assertThat(count("trip_members WHERE trip_id = ?")).as("no membership made").isEqualTo(4);
        assertThat(statusOf(settings(owner, "JPY", null))).as("identities do not lock").isEqualTo(200);
    }

    @Test
    void atTheHistoryLimitPreparingFailsWholeAndSaysSo() throws Exception {
        jdbc.update("INSERT INTO trip_participants (trip_id, guest_name) SELECT ?, 'G' FROM generate_series(1, ?)",
                trip, ExpenseLimits.MAX_PARTICIPANTS - 4);
        join(trip, user("N1"));
        join(trip, user("N2"));

        ResultActions result = prepareCall(owner);

        assertThat(outcome(result)).isEqualTo("409 participant_limit_reached");
        assertThat(json(result).get("limit").asInt()).isEqualTo(500);
        assertThat(json(result).get("unprepared").asInt()).isEqualTo(2);
        assertThat(count("trip_participants WHERE trip_id = ?")).as("not even one of them").isEqualTo(499);
        // The people already prepared are still known and usable.
        assertThat(person(summary(owner), ana).get("participantId").asString()).isEqualTo(ids.get(ana).toString());
        assertThat(statusOf(create(owner, expense(10, ana, bob)))).isEqualTo(201);
        // Exactly up to the limit is fine.
        jdbc.update("DELETE FROM trip_participants WHERE id = (SELECT id FROM trip_participants "
                + "WHERE trip_id = ? AND guest_name IS NOT NULL LIMIT 1)", trip);
        assertThat(statusOf(prepareCall(owner))).isEqualTo(200);
        assertThat(count("trip_participants WHERE trip_id = ?")).isEqualTo(500);
    }

    // ---- settings

    @Test
    void currencyAndBudgetChangeTogetherUntilTheFirstExpenseThenOnlyTheBudget() throws Exception {
        jdbc.update("UPDATE trips SET description = 'D' WHERE id = ?", trip);
        JsonNode initial = summary(ana);
        assertThat(initial.get("currency").asString()).isEqualTo("EUR");
        assertThat(initial.get("minorUnitDigits").asInt()).isEqualTo(2);
        assertThat(initial.get("budgetMinor").isNull()).isTrue();
        assertThat(initial.get("budgetRemainingMinor").isNull()).isTrue();
        assertThat(initial.get("currencyLocked").asBoolean()).isFalse();
        assertThat(initial.get("canManageSettings").asBoolean()).isFalse();

        JsonNode yen = json(settings(owner, "JPY", 50_000L));
        assertThat(yen.get("minorUnitDigits").asInt()).isZero();
        assertThat(yen.get("budgetRemainingMinor").asLong()).isEqualTo(50_000);
        assertThat(yen.get("canManageSettings").asBoolean()).isTrue();
        // The budget is whatever the request says, never the old number in a new currency.
        assertThat(json(settings(owner, "USD", null)).get("budgetMinor").isNull()).isTrue();
        Object updated = jdbc.queryForObject("SELECT updated_at FROM trips WHERE id = ?", Object.class, trip);
        settings(owner, "USD", null);
        assertThat(jdbc.queryForObject("SELECT updated_at FROM trips WHERE id = ?", Object.class, trip))
                .as("no change, no write").isEqualTo(updated);

        assertThat(outcome(create(ana, expense(100, ana, ana)))).isEqualTo("409 currency_changed");
        var dollars = expense(100, ana, ana);
        dollars.put("currency", "USD");
        UUID id = created(ana, dollars);

        assertThat(outcome(settings(owner, "EUR", 5L))).isEqualTo("409 currency_locked");
        assertThat(jdbc.queryForMap("SELECT currency, budget_minor FROM trips WHERE id = ?", trip))
                .as("the refusal changed neither").containsEntry("currency", "USD")
                .containsEntry("budget_minor", null);
        assertThat(json(settings(owner, "USD", 900L)).get("currencyLocked").asBoolean()).isTrue();
        remove(ana, id);
        assertThat(outcome(settings(owner, "EUR", 900L))).as("a deleted expense still locks")
                .isEqualTo("409 currency_locked");
        assertThat(summary(owner).get("currencyLocked").asBoolean()).isTrue();
        assertThat(json(settings(owner, "USD", null)).get("budgetMinor").isNull()).isTrue();
        assertThat(jdbc.queryForMap("SELECT name, description, currency, budget_minor FROM trips WHERE id = ?", trip))
                .containsEntry("name", "T").containsEntry("description", "D").containsEntry("currency", "USD")
                .containsEntry("budget_minor", null);
    }

    // ---- create, list, replace, delete

    @Test
    void anExpenseIsAnsweredAsStoredWithTheServersShares() throws Exception {
        var body = expense(10_000, bob, owner, ana, bob);
        body.put("description", "  Taxi ");
        body.put("notes", "to the airport");
        body.put("date", "2020-01-01");

        ResultActions result = create(ana, body);

        assertThat(statusOf(result)).isEqualTo(201);
        JsonNode saved = json(result);
        assertThat(result.andReturn().getResponse().getHeader("Location"))
                .isEqualTo(base() + "/expenses/" + saved.get("id").asString());
        assertThat(saved.get("description").asString()).isEqualTo("Taxi");
        assertThat(saved.get("createdByUserId").asString()).isEqualTo(ana.toString());
        assertThat(saved.get("payerParticipantId").asString()).isEqualTo(ids.get(bob).toString());
        assertThat(saved.get("version").asInt()).isZero();
        assertThat(saved.get("date").asString()).isEqualTo("2020-01-01");
        assertThat(saved.has("clientKey")).isFalse();
        List<String> order = ids.values().stream().map(UUID::toString).sorted().toList();
        assertThat(strings(saved.get("shares"), "participantId")).isEqualTo(order);
        assertThat(strings(saved.get("shares"), "amountMinor")).containsExactly("3334", "3333", "3333");
        assertThat(json(list(ana)).get("items").get(0)).isEqualTo(saved);
    }

    @Test
    void anExactSplitIsKeptAsSentAndTheListIsNewestDateThenNewestFirst() throws Exception {
        var exact = expense(100, owner, ana, bob);
        exact.put("splitMethod", "EXACT");
        exact.put("shares", List.of(Map.of("participantId", ids.get(ana).toString(), "amountMinor", 99),
                Map.of("participantId", ids.get(bob).toString(), "amountMinor", 1)));
        UUID older = created(ana, exact);
        var later = expense(5, ana, ana);
        later.put("date", "2027-05-04");
        UUID newest = created(ana, later);
        UUID sameDayLater = created(bob, expense(7, bob, bob));

        JsonNode items = json(list(owner)).get("items");

        assertThat(strings(items, "id")).containsExactly(newest.toString(), sameDayLater.toString(), older.toString());
        Map<String, Long> amounts = new java.util.HashMap<>();
        items.get(2).get("shares").forEach(share -> amounts.put(share.get("participantId").asString(),
                share.get("amountMinor").asLong()));
        assertThat(amounts).isEqualTo(Map.of(ids.get(ana).toString(), 99L, ids.get(bob).toString(), 1L));
    }

    /** Creation times set against the id order, then all equal: neither rule can pass by chance. */
    @Test
    void withinADateTheNewestComesFirstAndEqualTimesAreOrderedById() throws Exception {
        List<UUID> made = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            made.add(created(ana, expense(10, ana, ana)));
        }
        List<String> byId = made.stream().map(UUID::toString).sorted().toList();
        for (int i = 0; i < byId.size(); i++) {
            // The greater the id, the newer.
            jdbc.update("UPDATE expenses SET created_at = timestamptz '2027-01-01 00:00Z' + ? * interval '1 second' "
                    + "WHERE id = ?::uuid", i, byId.get(i));
        }
        assertThat(strings(json(list(owner)).get("items"), "id")).isEqualTo(byId.reversed());

        jdbc.update("UPDATE expenses SET created_at = timestamptz '2027-01-01 00:00Z' WHERE trip_id = ?", trip);
        assertThat(strings(json(list(owner)).get("items"), "id")).isEqualTo(byId);
    }

    @Test
    void listingTakesTheSameNumberOfStatementsForOneExpenseOrMany() throws Exception {
        created(ana, expense(10, ana, ana, bob));
        var statistics = entities.unwrap(SessionFactory.class).getStatistics();
        statistics.clear();
        list(ana);
        long forOne = statistics.getPrepareStatementCount();
        for (int i = 0; i < 6; i++) {
            created(ana, expense(10, ana, ana, bob));
        }
        statistics.clear();
        list(ana);

        assertThat(statistics.getPrepareStatementCount()).isEqualTo(forOne).isPositive();
    }

    @Test
    void aStaleVersionIsRefusedAndAnUnchangedReplacementWritesNothing() throws Exception {
        var body = expense(100, ana, ana, bob);
        UUID id = created(ana, body);
        var before = row(id);

        JsonNode same = json(replace(ana, id, 0, body));
        assertThat(same.get("version").asInt()).isZero();
        assertThat(row(id)).isEqualTo(before);

        var changed = expense(55, bob, bob);
        JsonNode after = json(replace(ana, id, 0, changed));
        assertThat(after.get("version").asInt()).isEqualTo(1);
        assertThat(after.get("amountMinor").asLong()).isEqualTo(55);
        assertThat(after.get("shares").size()).isEqualTo(1);
        assertThat(row(id)).containsEntry("client_key", before.get("client_key"))
                .containsEntry("create_fingerprint", before.get("create_fingerprint"))
                .containsEntry("created_at", before.get("created_at"));

        var stored = records();
        assertThat(outcome(replace(ana, id, 0, body))).isEqualTo("409 expense_changed");
        assertThat(outcome(replace(ana, id, 0, changed))).as("stale even when it changes nothing")
                .isEqualTo("409 expense_changed");
        var dollars = expense(55, bob, bob);
        dollars.put("currency", "USD");
        assertThat(outcome(replace(ana, id, 1, dollars))).isEqualTo("409 currency_changed");
        assertThat(outcome(replace(ana, UUID.randomUUID(), 0, body))).isEqualTo("404 expense_not_found");
        assertThat(records()).isEqualTo(stored);
    }

    @Test
    void anExpenseOfAnotherTripAndItsPeopleCannotBeUsed() throws Exception {
        UUID mine = created(ana, expense(100, ana, ana));
        UUID other = trip(owner);
        join(other, ana);
        String there = "/api/v1/trips/" + other;
        UUID foreign = UUID.fromString(json(send(owner, post(there + "/finance/participants/prepare")))
                .get("items").get(0).get("participantId").asString());
        var before = records();

        Map<String, Object> body = expense(5, ana, ana);
        body.put("version", 0);
        assertThat(outcome(send(owner, put(there + "/expenses/" + mine), text(body))))
                .isEqualTo("404 expense_not_found");
        assertThat(outcome(send(owner, delete(there + "/expenses/" + mine)))).isEqualTo("404 expense_not_found");
        var payer = expense(5, ana, ana);
        payer.put("payerParticipantId", foreign.toString());
        assertThat(outcome(create(owner, payer))).isEqualTo("409 participant_not_eligible");
        var share = expense(5, ana, ana);
        share.put("shares", List.of(Map.of("participantId", foreign.toString())));
        assertThat(outcome(create(owner, share))).isEqualTo("409 participant_not_eligible");
        assertThat(outcome(replace(owner, mine, 0, share))).isEqualTo("409 participant_not_eligible");
        assertThat(records()).isEqualTo(before);
        assertThat(json(send(owner, get(there + "/expenses"))).get("items").size()).isZero();
    }

    @Test
    void formerMembersStayOnTheirExpensesButAreNeverAddedToOne() throws Exception {
        UUID shared = created(ana, expense(90, bob, owner, ana, bob)); // bob pays and shares
        UUID withoutBob = created(ana, expense(10, ana, ana));
        leaveSql(bob);

        assertThat(outcome(create(ana, expense(10, bob, ana)))).isEqualTo("409 participant_not_eligible");
        assertThat(outcome(create(ana, expense(10, ana, bob)))).isEqualTo("409 participant_not_eligible");
        assertThat(outcome(replace(ana, withoutBob, 0, expense(10, ana, ana, bob))))
                .isEqualTo("409 participant_not_eligible");
        assertThat(outcome(replace(ana, withoutBob, 0, expense(10, bob, ana))))
                .isEqualTo("409 participant_not_eligible");
        // On the expense already: kept, re-allocated, in either role, or removed.
        assertThat(statusOf(replace(ana, shared, 0, expense(120, bob, owner, ana, bob)))).isEqualTo(200);
        assertThat(statusOf(replace(ana, shared, 1, expense(120, ana, bob)))).as("payer to share only")
                .isEqualTo(200);
        assertThat(statusOf(replace(ana, shared, 2, expense(120, bob, ana)))).as("share to payer only")
                .isEqualTo(200);
        assertThat(statusOf(replace(ana, shared, 3, expense(120, ana, ana)))).as("removed").isEqualTo(200);
        assertThat(outcome(replace(ana, shared, 4, expense(120, ana, bob)))).as("and then he is off it")
                .isEqualTo("409 participant_not_eligible");
    }

    @Test
    void aFormerMemberWhoOnlyPaidStaysAsPayer() throws Exception {
        UUID id = created(ana, expense(90, bob, owner, ana)); // bob paid and owes nothing
        leaveSql(bob);

        ResultActions result = replace(ana, id, 0, expense(120, bob, owner, ana));

        assertThat(statusOf(result)).isEqualTo(200);
        assertThat(json(result).get("payerParticipantId").asString()).isEqualTo(ids.get(bob).toString());
    }

    @Test
    void aChangeOfAnySingleFieldIsStored() throws Exception {
        var body = expense(100, ana, ana, bob);
        UUID id = created(ana, body);
        String[][] changes = {{"description", "Lunch", "description"}, {"category", "OTHER", "category"},
            {"date", "2027-05-03", "expense_date"}, {"notes", "with wine", "notes"}, {"splitMethod", "EXACT", null}};
        int version = 0;
        for (String[] change : changes) {
            body.put(change[0], change[1]);
            if (change[0].equals("splitMethod")) {
                // The same stored shares, asked for as exact amounts.
                body.put("shares", List.of(Map.of("participantId", ids.get(ana).toString(), "amountMinor", 50),
                        Map.of("participantId", ids.get(bob).toString(), "amountMinor", 50)));
            }

            JsonNode after = json(replace(ana, id, version, body));

            assertThat(after.get("version").asInt()).as(change[0]).isEqualTo(++version);
            assertThat(after.get(change[0]).asString()).as(change[0]).isEqualTo(change[1]);
            if (change[2] != null) {
                assertThat(String.valueOf(row(id).get(change[2]))).isEqualTo(change[1]);
            }
        }
        assertThat(row(id)).containsEntry("split_method", "EXACT");
    }

    // ---- bodies, as an authorized caller sends them

    @Test
    void theRoutesRefuseWrongAndOversizedBodiesAndWriteNothing() throws Exception {
        UUID id = created(ana, expense(100, ana, ana));
        var before = records();
        var wrong = expense(100, ana, ana);
        wrong.put("amountMinor", 10.5);
        wrong.put("version", 0);
        String padding = " ".repeat(ExpenseRequests.MAX_BODY_BYTES);
        var valid = expense(5, ana, ana);
        valid.put("version", 0);

        for (var request : List.of(post(base() + "/expenses"), put(base() + "/expenses/" + id))) {
            ResultActions invalid = send(ana, request, text(wrong));
            assertThat(statusOf(invalid)).isEqualTo(400);
            assertThat(strings(json(invalid).get("errors"), "field")).containsExactly("amountMinor");
        }
        for (ResultActions oversized : List.of(send(ana, post(base() + "/expenses"), text(valid) + padding),
                send(ana, put(base() + "/expenses/" + id), text(valid) + padding),
                send(owner, put(base() + "/finance/settings"), "{\"currency\":\"EUR\",\"budgetMinor\":5}" + padding))) {
            assertThat(statusOf(oversized)).isEqualTo(400);
            assertThat(json(oversized).get("detail").asString()).isEqualTo("Malformed request body.");
        }
        ResultActions settings = send(owner, put(base() + "/finance/settings"), "{\"currency\":\"EUR\"}");
        assertThat(strings(json(settings).get("errors"), "field")).containsExactly("budgetMinor", "expected");
        assertThat(records()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT budget_minor FROM trips WHERE id = ?", Long.class, trip)).isNull();
    }

    @Test
    void deletingKeepsTheRecordAndTakesItOutOfEverything() throws Exception {
        UUID id = created(ana, expense(100, ana, ana, bob));
        var before = row(id);

        assertThat(statusOf(remove(ana, id))).isEqualTo(204);

        assertThat(json(list(ana)).get("items").size()).isZero();
        JsonNode summary = summary(ana);
        assertThat(summary.get("totalSpentMinor").asLong()).isZero();
        assertThat(summary.get("expenseCount").asInt()).isZero();
        assertThat(summary.get("categories").size()).isZero();
        assertThat(summary.get("suggestedTransfers").size()).isZero();
        assertThat(balance(summary, bob)).isZero();
        assertThat(row(id)).containsEntry("deleted_by", ana)
                .containsEntry("client_key", before.get("client_key"))
                .containsEntry("create_fingerprint", before.get("create_fingerprint"))
                .extractingByKey("deleted_at").isNotNull();
        assertThat(count("expense_shares WHERE trip_id = ?")).isEqualTo(2);
        assertThat(outcome(remove(ana, id))).isEqualTo("404 expense_not_found");
        assertThat(outcome(replace(ana, id, 0, expense(1, ana, ana)))).isEqualTo("404 expense_not_found");
    }

    // ---- idempotency

    @Test
    void aReplayAnswersTheExpenseAsItIsNowWhateverChangedSince() throws Exception {
        var body = expense(100, bob, ana, bob);
        UUID id = created(ana, body);

        ResultActions replay = create(ana, body);
        assertThat(statusOf(replay)).isEqualTo(200);
        assertThat(json(replay).get("id").asString()).isEqualTo(id.toString());
        // Written another way, it is the same request.
        var rewritten = new java.util.LinkedHashMap<>(body);
        rewritten.put("description", " Dinner ");
        rewritten.put("shares", ((List<?>) body.get("shares")).reversed());
        assertThat(statusOf(create(ana, rewritten))).isEqualTo(200);

        replace(owner, id, 0, expense(777, owner, owner));
        leaveSql(bob); // named in the original request
        seed(ExpenseLimits.MAX_LIVE_EXPENSES - 1, false);
        assertThat(outcome(create(ana, expense(1, ana, ana)))).isEqualTo("409 expense_limit_reached");

        ResultActions late = create(ana, body);
        assertThat(statusOf(late)).isEqualTo(200);
        assertThat(json(late).get("amountMinor").asLong()).isEqualTo(777);
        assertThat(json(late).get("version").asInt()).isEqualTo(1);
        assertThat(count("expenses WHERE trip_id = ?")).isEqualTo(ExpenseLimits.MAX_LIVE_EXPENSES);
    }

    @Test
    void aKeyStandsForOneRequestOfOneCreatorInOneTripEvenAfterDeletion() throws Exception {
        var body = expense(100, ana, ana, bob);
        UUID id = created(ana, body);
        var other = new java.util.LinkedHashMap<>(body);
        other.put("amountMinor", 101);

        assertThat(outcome(create(ana, other))).isEqualTo("409 duplicate_key_mismatch");
        // Another member with the same key creates their own: nothing of Ana's is answered.
        assertThat(created(bob, body)).isNotEqualTo(id);

        remove(ana, id);
        assertThat(outcome(create(ana, body))).isEqualTo("404 expense_not_found");
        assertThat(outcome(create(ana, other))).isEqualTo("409 duplicate_key_mismatch");
        assertThat(count("expenses WHERE trip_id = ?")).isEqualTo(2);
        leaveSql(ana);
        assertThat(outcome(create(ana, body))).as("a replay still needs access").isEqualTo("404");

        UUID second = trip(owner);
        UUID there = UUID.fromString(json(send(owner, post("/api/v1/trips/" + second + "/finance/participants/prepare")))
                .get("items").get(0).get("participantId").asString());
        var elsewhere = new java.util.LinkedHashMap<>(body);
        elsewhere.put("payerParticipantId", there.toString());
        elsewhere.put("shares", List.of(Map.of("participantId", there.toString())));
        // The same account with the same key in both trips: two expenses.
        var here = expense(100, owner, owner);
        here.put("clientKey", body.get("clientKey"));
        UUID first = created(owner, here);
        ResultActions inSecond = send(owner, post("/api/v1/trips/" + second + "/expenses"), text(elsewhere));
        assertThat(statusOf(inSecond)).isEqualTo(201);
        assertThat(json(inSecond).get("id").asString()).isNotEqualTo(first.toString());
    }

    @Test
    void deletedRecordsCountTowardsTheHistoryLimit() throws Exception {
        seed(ExpenseLimits.MAX_EXPENSE_RECORDS - 1, true);
        var last = expense(1, ana, ana);
        UUID id = created(ana, last);

        assertThat(outcome(create(ana, expense(1, ana, ana)))).isEqualTo("409 expense_limit_reached");
        remove(ana, id);
        assertThat(outcome(create(ana, expense(1, ana, ana)))).isEqualTo("409 expense_limit_reached");
        assertThat(count("expenses WHERE trip_id = ?")).isEqualTo(ExpenseLimits.MAX_EXPENSE_RECORDS);
    }

    // ---- summary

    /** The worked example of the report: 90 by Olga for all, 100 by Ana for all, 40 by Bob for Olga and Ana. */
    @Test
    void theSummaryAddsUpPaidShareBalanceSuggestionsCategoriesAndBudget() throws Exception {
        settings(owner, "EUR", 20_000L);
        created(owner, expense(9000, owner, owner, ana, bob));
        var taxi = expense(10_000, ana, owner, ana, bob);
        taxi.put("category", "TRANSPORT");
        created(ana, taxi);
        var museum = expense(4000, bob, owner, ana);
        museum.put("category", "ACTIVITIES");
        created(bob, museum);
        // Two in one category: the totals are sums, and the order is the categories', not the amounts'.
        var ticket = expense(6000, bob, bob);
        ticket.put("category", "ACTIVITIES");
        created(bob, ticket);
        var refund = expense(6000, bob, bob);
        refund.put("category", "OTHER");
        UUID dropped = created(bob, refund);
        remove(bob, dropped);

        JsonNode summary = summary(bob);

        assertThat(summary.get("totalSpentMinor").asLong()).isEqualTo(29_000);
        assertThat(summary.get("expenseCount").asInt()).isEqualTo(4);
        assertThat(summary.get("budgetRemainingMinor").asLong()).isEqualTo(-9000);
        assertThat(summary.get("overBudget").asBoolean()).isTrue();
        // The extra cent of the taxi goes to the lowest participant id.
        UUID lowest = ids.entrySet().stream().min(Map.Entry.comparingByValue(java.util.Comparator.comparing(
                UUID::toString))).orElseThrow().getKey();
        Map<UUID, Long> share = new java.util.HashMap<>(Map.of(owner, 8333L, ana, 8333L, bob, 12_333L));
        share.merge(lowest, 1L, Long::sum);
        Map<UUID, Long> paid = Map.of(owner, 9000L, ana, 10_000L, bob, 10_000L);
        long sum = 0;
        for (UUID who : List.of(owner, ana, bob)) {
            JsonNode person = person(summary, who);
            assertThat(person.get("paidMinor").asLong()).isEqualTo(paid.get(who));
            assertThat(person.get("shareMinor").asLong()).isEqualTo(share.get(who));
            assertThat(balance(summary, who)).isEqualTo(paid.get(who) - share.get(who));
            sum += balance(summary, who);
        }
        assertThat(sum).isZero();
        assertThat(summary.get("me")).isEqualTo(person(summary, bob));
        JsonNode transfers = summary.get("suggestedTransfers");
        assertThat(strings(transfers, "fromParticipantId")).containsOnly(ids.get(bob).toString());
        assertThat(strings(transfers, "toParticipantId"))
                .containsExactly(ids.get(ana).toString(), ids.get(owner).toString());
        assertThat(strings(transfers, "amountMinor")).containsExactly(
                String.valueOf(balance(summary, ana)), String.valueOf(balance(summary, owner)));
        assertThat(strings(summary.get("categories"), "category"))
                .containsExactly("TRANSPORT", "FOOD_AND_DRINK", "ACTIVITIES");
        assertThat(strings(summary.get("categories"), "amountMinor")).containsExactly("10000", "9000", "10000");
        assertThat(json(settings(owner, "EUR", 29_000L)).get("overBudget").asBoolean()).as("spent exactly").isFalse();
    }

    @Test
    void formerMembersStayInTheSummaryWithTheirBalanceAndLeavingIsNotBlocked() throws Exception {
        created(bob, expense(100, bob, owner, bob));
        long owed = balance(summary(owner), bob);

        assertThat(statusOf(send(bob, post(base() + "/leave")))).isEqualTo(204);

        JsonNode after = summary(owner);
        JsonNode gone = person(after, bob);
        assertThat(gone.get("currentMember").asBoolean()).isFalse();
        assertThat(gone.get("displayName").asString()).isEqualTo("Bob");
        assertThat(gone.get("participantId").asString()).isEqualTo(ids.get(bob).toString());
        assertThat(balance(after, bob)).isEqualTo(owed).isPositive();
        assertThat(strings(after.get("participants"), "userId")).containsExactly(owner.toString(), ana.toString(),
                bob.toString());
        assertThat(statusOf(summaryCall(bob))).as("a balance gives no access").isEqualTo(404);
        join(trip, bob);
        assertThat(balance(summary(bob), bob)).isEqualTo(owed);
    }

    @Test
    void deletingTheTripTakesItsRecords() throws Exception {
        created(ana, expense(100, ana, ana, bob));

        assertThat(statusOf(send(owner, delete(base())))).isEqualTo(204);

        assertThat(records()).isEmpty();
    }
}
