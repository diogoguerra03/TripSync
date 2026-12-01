package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.testsupport.TestDatabase;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/** The settlement routes and what recorded payments do to the summary. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=3",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class SettlementApiTest extends ExpenseApiSupport {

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

    /** Net balances of owner, Ana and Bob. */
    private List<Long> balances() throws Exception {
        JsonNode summary = summary(owner);
        return List.of(person(summary, owner).get("balanceMinor").asLong(),
                person(summary, ana).get("balanceMinor").asLong(),
                person(summary, bob).get("balanceMinor").asLong());
    }

    private List<String> transfers() throws Exception {
        Map<String, String> names = new LinkedHashMap<>();
        names.put(ids.get(owner).toString(), "owner");
        names.put(ids.get(ana).toString(), "ana");
        names.put(ids.get(bob).toString(), "bob");
        List<String> shown = new ArrayList<>();
        summary(owner).get("suggestedTransfers").forEach(t -> shown.add(
                names.get(t.get("fromParticipantId").asString()) + ">"
                        + names.get(t.get("toParticipantId").asString()) + ":" + t.get("amountMinor").asLong()));
        return shown;
    }

    /** Ana owes Bob 22458: Bob paid 44916, split with Ana. */
    private void anaOwesBob() throws Exception {
        created(owner, expense(44_916, bob, ana, bob));
    }

    private List<Map<String, Object>> records() {
        return jdbc.queryForList("SELECT * FROM settlements WHERE trip_id = ? ORDER BY id", trip);
    }

    // ---- access and permissions

    @Test
    void outsidersAndFormerMembersFindNoTripAndNothingIsReadOrWritten() throws Exception {
        anaOwesBob();
        UUID id = paid(ana, payment(100, ana, bob));
        leaveSql(ana);
        var before = records();
        for (UUID stranger : List.of(outsider, ana)) {
            for (ResultActions result : List.of(payments(stranger), pay(stranger, payment(5, bob, owner)),
                    unpay(stranger, id), send(stranger, post(base() + "/settlements"), "not json"))) {
                assertThat(statusOf(result)).isEqualTo(404);
                assertThat(json(result).get("detail").asString()).isEqualTo("Trip not found.");
            }
        }
        assertThat(records()).isEqualTo(before);
        assertThat(statusOf(send(owner, get("/api/v1/trips/" + UUID.randomUUID() + "/settlements")))).isEqualTo(404);
        assertThat(statusOf(send(owner, delete(base() + "/settlements/1-2-3-4-5")))).isEqualTo(400);
        assertThat(statusOf(send(owner, get("/api/v1/trips/nope/settlements")))).isEqualTo(400);
    }

    @Test
    void theOwnerRecordsBetweenAnyTwoAndAMemberOnlyWhatTheyPaidOrReceived() throws Exception {
        assertThat(statusOf(pay(owner, payment(5, ana, bob)))).as("owner, two others").isEqualTo(201);
        assertThat(statusOf(pay(ana, payment(6, ana, bob)))).as("sender").isEqualTo(201);
        assertThat(statusOf(pay(bob, payment(7, ana, bob)))).as("recipient").isEqualTo(201);
        assertThat(statusOf(pay(ana, payment(5, owner, bob)))).as("neither").isEqualTo(403);
        assertThat(records()).hasSize(3);
    }

    @Test
    void theOwnerDeletesWhatTheyNeitherRecordedNorTookPartIn() throws Exception {
        UUID id = paid(ana, payment(5, ana, bob));
        assertThat(strings(json(payments(owner)).get("items"), "canDelete")).containsExactly("true");
        assertThat(statusOf(unpay(owner, id))).isEqualTo(204);
    }

    @Test
    void aFormerMemberWhoIsStillOwedCanBePaid() throws Exception {
        anaOwesBob();
        leaveSql(bob);

        assertThat(statusOf(pay(owner, payment(22_458, ana, bob)))).isEqualTo(201);
        assertThat(outcome(pay(owner, payment(1, ana, bob)))).isEqualTo("409 participant_not_eligible");
    }

    @Test
    void aMemberWithoutAnIdentityRecordsNothing() throws Exception {
        UUID late = user("Late");
        join(trip, late);

        assertThat(statusOf(pay(late, payment(5, ana, bob)))).isEqualTo(403);
        assertThat(records()).isEmpty();
        assertThat(count("trip_participants WHERE trip_id = ?")).isEqualTo(3);
    }

    @Test
    void theOwnerTheCreatorTheSenderAndTheRecipientDeleteAndNobodyElse() throws Exception {
        // The owner records between Ana and Bob; a fourth member has nothing to do with it.
        UUID late = user("Late");
        join(trip, late);
        for (UUID who : List.of(owner, ana, bob)) {
            UUID id = paid(owner, payment(5, ana, bob));
            assertThat(strings(json(payments(who)).get("items"), "canDelete")).containsExactly("true");
            assertThat(statusOf(unpay(who, id))).isEqualTo(204);
        }
        UUID id = paid(owner, payment(5, ana, bob));
        assertThat(strings(json(payments(late)).get("items"), "canDelete")).containsExactly("false");
        assertThat(statusOf(unpay(late, id))).isEqualTo(403);

        // The creator who is neither party: an owner who has handed the trip over since.
        assertThat(statusOf(send(owner, post(base() + "/ownership"), "{\"userId\":\"" + late + "\"}")))
                .isEqualTo(204);
        assertThat(strings(json(payments(owner)).get("items"), "canDelete")).containsExactly("true");
        assertThat(statusOf(unpay(owner, id))).isEqualTo(204);
        // ... and as an ordinary member now records only their own.
        assertThat(statusOf(pay(owner, payment(5, ana, bob)))).isEqualTo(403);
        assertThat(statusOf(pay(late, payment(5, ana, bob)))).isEqualTo(201);
    }

    // ---- what is recorded and what it does

    @Test
    void aRecordedPaymentAnswersWhatIsStoredAndIsListedNewestDateFirst() throws Exception {
        var body = payment(250, ana, bob);
        body.put("note", "  cash at the door ");
        ResultActions result = pay(ana, body);

        assertThat(statusOf(result)).isEqualTo(201);
        JsonNode saved = json(result);
        String id = saved.get("id").asString();
        assertThat(result.andReturn().getResponse().getHeader("Location"))
                .isEqualTo(base() + "/settlements/" + id);
        assertThat(saved.propertyNames()).containsExactlyInAnyOrder("id", "tripId", "currency", "fromParticipantId",
                "toParticipantId", "amountMinor", "date", "note", "createdByUserId", "createdAt", "canDelete");
        assertThat(saved.get("fromParticipantId").asString()).isEqualTo(ids.get(ana).toString());
        assertThat(saved.get("amountMinor").asLong()).isEqualTo(250);
        assertThat(saved.get("note").asString()).isEqualTo("cash at the door");
        assertThat(saved.get("createdByUserId").asString()).isEqualTo(ana.toString());

        var later = payment(1, ana, bob);
        later.put("date", "2027-05-09");
        UUID newest = paid(ana, later);
        UUID sameDay = paid(ana, payment(2, ana, bob));
        assertThat(strings(json(payments(bob)).get("items"), "id"))
                .containsExactly(newest.toString(), sameDay.toString(), id);
    }

    @Test
    void partialAndFullPaymentsMoveBalancesToZeroAndNeverChangeSpending() throws Exception {
        anaOwesBob();
        settings(owner, "EUR", 100_000L);
        JsonNode before = summary(owner);
        assertThat(balances()).containsExactly(0L, -22_458L, 22_458L);
        assertThat(transfers()).containsExactly("ana>bob:22458");

        UUID first = paid(ana, payment(10_000, ana, bob));
        assertThat(balances()).containsExactly(0L, -12_458L, 12_458L);
        assertThat(transfers()).containsExactly("ana>bob:12458");

        paid(bob, payment(12_458, ana, bob));
        JsonNode settled = summary(owner);
        assertThat(balances()).containsExactly(0L, 0L, 0L);
        assertThat(transfers()).isEmpty();
        assertThat(settled.get("settlementCount").asInt()).isEqualTo(2);
        assertThat(person(settled, ana).get("sentMinor").asLong()).isEqualTo(22_458);
        assertThat(person(settled, bob).get("receivedMinor").asLong()).isEqualTo(22_458);
        for (String unchanged : List.of("totalSpentMinor", "expenseCount", "categories", "budgetMinor",
                "budgetRemainingMinor", "overBudget")) {
            assertThat(settled.get(unchanged)).as(unchanged).isEqualTo(before.get(unchanged));
        }
        assertThat(person(settled, ana).get("shareMinor")).isEqualTo(person(before, ana).get("shareMinor"));
        assertThat(person(settled, bob).get("paidMinor")).isEqualTo(person(before, bob).get("paidMinor"));
        assertThat(json(list(owner)).get("items").size()).isEqualTo(1);

        assertThat(statusOf(unpay(ana, first))).isEqualTo(204);
        assertThat(balances()).containsExactly(0L, -10_000L, 10_000L);
        assertThat(summary(owner).get("settlementCount").asInt()).isEqualTo(1);
        assertThat(transfers()).containsExactly("ana>bob:10000");
    }

    @Test
    void aPaymentAboveWhatIsOwedOrWithNothingOwedIsRecordedAndReversesBalances() throws Exception {
        anaOwesBob();
        paid(ana, payment(30_000, ana, bob));
        assertThat(balances()).containsExactly(0L, 7_542L, -7_542L);
        assertThat(transfers()).containsExactly("bob>ana:7542");

        // Nothing is suggested between these two at all.
        paid(owner, payment(100, owner, ana));
        assertThat(balances()).containsExactly(100L, 7_442L, -7_542L);
        assertThat(balances().stream().mapToLong(Long::longValue).sum()).isZero();
    }

    @Test
    void theWorkedExampleOfTheArchitectureAddsUpToZeroAndSuggestsAgain() throws Exception {
        created(owner, expense(9_000, owner, owner, ana, bob));
        created(owner, expense(9_900, ana, owner, ana, bob));
        created(owner, expense(4_000, bob, owner, ana));
        paid(bob, payment(1_000, bob, ana));

        List<Long> after = balances();
        // Amounts that divide evenly, so the figures do not depend on the (random) participant ids.
        assertThat(after).containsExactly(700L, 600L, -1_300L);
        assertThat(transfers()).containsExactly("bob>owner:700", "bob>ana:600");
        assertThat(after.stream().mapToLong(Long::longValue).sum()).isZero();
        long suggested = 0;
        for (JsonNode transfer : summary(owner).get("suggestedTransfers")) {
            suggested += transfer.get("amountMinor").asLong();
        }
        assertThat(suggested).isEqualTo(after.stream().filter(b -> b > 0).mapToLong(Long::longValue).sum());
    }

    @Test
    void aLaterExpenseChangeLeavesThePaymentAndOnlyMovesBalances() throws Exception {
        UUID expense = created(owner, expense(200, bob, ana, bob));
        paid(ana, payment(100, ana, bob));
        var before = records();
        assertThat(statusOf(remove(owner, expense))).isEqualTo(204);
        assertThat(records()).isEqualTo(before);
        assertThat(balances()).containsExactly(0L, 100L, -100L);
    }

    // ---- who may be named

    @Test
    void aFormerMemberCanBeNamedOnlyWhileTheirBalanceIsNotZero() throws Exception {
        anaOwesBob();
        UUID late = user("Late");
        join(trip, late);
        prepare(owner).get("items").forEach(item -> ids.put(UUID.fromString(item.get("userId").asString()),
                UUID.fromString(item.get("participantId").asString())));
        leaveSql(ana);
        leaveSql(late); // settled when they left

        assertThat(outcome(pay(owner, payment(5, late, bob)))).isEqualTo("409 participant_not_eligible");
        assertThat(outcome(pay(owner, payment(5, bob, late)))).isEqualTo("409 participant_not_eligible");
        assertThat(statusOf(pay(owner, payment(20_000, ana, bob)))).isEqualTo(201);
        assertThat(statusOf(pay(bob, payment(2_458, ana, bob)))).isEqualTo(201);
        assertThat(outcome(pay(owner, payment(1, ana, bob)))).as("settled now")
                .isEqualTo("409 participant_not_eligible");
        // Two former members: both need a balance.
        assertThat(outcome(pay(owner, payment(1, ana, late)))).isEqualTo("409 participant_not_eligible");
        // History keeps them.
        assertThat(person(summary(owner), ana).get("currentMember").asBoolean()).isFalse();
        assertThat(person(summary(owner), ana).get("sentMinor").asLong()).isEqualTo(22_458);

        // Rejoining makes the same identity eligible again.
        join(trip, ana);
        assertThat(statusOf(pay(owner, payment(1, ana, bob)))).isEqualTo(201);
    }

    @Test
    void peopleOfAnotherTripAndUnknownIdsAreRefusedAlikeAndGrantNothing() throws Exception {
        UUID elsewhere = trip(outsider);
        UUID theirs = UUID.randomUUID();
        jdbc.update("INSERT INTO trip_participants (id, trip_id, user_id) VALUES (?, ?, ?)", theirs, elsewhere,
                outsider);
        for (UUID wrong : List.of(theirs, UUID.randomUUID())) {
            var body = payment(5, ana, bob);
            body.put("toParticipantId", wrong.toString());
            assertThat(outcome(pay(owner, body))).isEqualTo("409 participant_not_eligible");
            assertThat(outcome(pay(ana, body))).isEqualTo("409 participant_not_eligible");
        }
        var self = payment(5, ana, bob);
        self.put("toParticipantId", ids.get(ana).toString());
        ResultActions refused = pay(ana, self);
        assertThat(statusOf(refused)).isEqualTo(400);
        assertThat(strings(json(refused).get("errors"), "field")).containsExactly("toParticipantId");
        assertThat(records()).isEmpty();
        assertThat(count("trip_members WHERE trip_id = ?")).isEqualTo(3);
    }

    // ---- currency

    @Test
    void anyRecordedPaymentEvenADeletedOneLocksTheCurrencyOfATripWithoutExpenses() throws Exception {
        var inDollars = payment(5, ana, bob);
        inDollars.put("currency", "USD");
        assertThat(outcome(pay(ana, inDollars))).isEqualTo("409 currency_changed");
        UUID id = paid(ana, payment(5, ana, bob));
        assertThat(summary(owner).get("currencyLocked").asBoolean()).isTrue();
        assertThat(outcome(settings(owner, "USD", null))).isEqualTo("409 currency_locked");

        assertThat(statusOf(unpay(ana, id))).isEqualTo(204);
        assertThat(summary(owner).get("currencyLocked").asBoolean()).isTrue();
        assertThat(summary(owner).get("settlementCount").asInt()).isZero();
        assertThat(outcome(settings(owner, "USD", null))).isEqualTo("409 currency_locked");
        assertThat(statusOf(settings(owner, "EUR", 5L))).as("the budget stays free").isEqualTo(200);
    }

    // ---- idempotency

    @Test
    void theSameKeyAndRequestAnswerTheRecordedPaymentWhateverHasHappenedSince() throws Exception {
        anaOwesBob();
        var body = payment(22_458, ana, bob);
        UUID id = paid(owner, body);
        // Settled, gone, no longer the owner's to record: still the same answer.
        leaveSql(ana);
        assertThat(statusOf(send(owner, post(base() + "/ownership"), "{\"userId\":\"" + bob + "\"}")))
                .isEqualTo(204);

        ResultActions again = pay(owner, body);
        assertThat(statusOf(again)).isEqualTo(200);
        assertThat(json(again).get("id").asString()).isEqualTo(id.toString());
        assertThat(records()).hasSize(1);
        // A new key is a new intention, and is checked.
        var other = new LinkedHashMap<>(body);
        other.put("clientKey", UUID.randomUUID().toString());
        assertThat(statusOf(pay(owner, other))).isEqualTo(403);
        assertThat(outcome(pay(bob, other))).isEqualTo("409 participant_not_eligible");
    }

    @Test
    void anotherRequestWithAUsedKeyIsRefusedAndADeletedPaymentIsNeverRecordedAgain() throws Exception {
        var body = payment(10, ana, bob);
        body.put("note", "cash");
        UUID id = paid(ana, body);
        for (Map.Entry<String, Object> change : Map.<String, Object>of("amountMinor", 11, "date", "2027-05-04",
                "note", "card", "fromParticipantId", ids.get(owner).toString()).entrySet()) {
            var other = new LinkedHashMap<>(body);
            other.put(change.getKey(), change.getValue());
            assertThat(outcome(pay(ana, other))).as(change.getKey()).isEqualTo("409 duplicate_key_mismatch");
        }
        // The key is the creator's: somebody else's equal value is another payment, once confirmed.
        assertThat(outcome(pay(bob, body))).isEqualTo("409 similar_settlement");
        var confirmed = new LinkedHashMap<>(body);
        confirmed.put("confirmedSimilarIds", List.of(id.toString()));
        assertThat(statusOf(pay(bob, confirmed))).isEqualTo(201);

        assertThat(statusOf(unpay(ana, id))).isEqualTo(204);
        assertThat(outcome(pay(ana, body))).isEqualTo("404 settlement_not_found");
        var other = new LinkedHashMap<>(body);
        other.put("amountMinor", 11);
        assertThat(outcome(pay(ana, other))).isEqualTo("409 duplicate_key_mismatch");
        assertThat(records()).hasSize(2);
        assertThat(count("settlements WHERE trip_id = ? AND deleted_at IS NULL")).isEqualTo(1);
    }

    // ---- deletion

    @Test
    void deletionIsSoftOnceOnlyAndAMissingRecordIsNotAMissingTrip() throws Exception {
        UUID id = paid(ana, payment(10, ana, bob));
        var before = records().get(0);

        assertThat(statusOf(unpay(bob, id))).isEqualTo(204);

        var after = records().get(0);
        assertThat(after.get("deleted_by")).isEqualTo(bob);
        assertThat(after.get("deleted_at")).isNotNull();
        for (String kept : List.of("amount_minor", "client_key", "create_fingerprint", "currency", "created_by",
                "from_participant_id", "to_participant_id")) {
            assertThat(after.get(kept)).as(kept).isEqualTo(before.get(kept));
        }
        assertThat(json(payments(owner)).get("items").size()).isZero();
        assertThat(outcome(unpay(owner, id))).isEqualTo("404 settlement_not_found");
        assertThat(outcome(unpay(owner, UUID.randomUUID()))).isEqualTo("404 settlement_not_found");

        UUID otherTrip = trip(owner);
        UUID here = paid(ana, payment(10, ana, bob));
        assertThat(outcome(send(owner, delete("/api/v1/trips/" + otherTrip + "/settlements/" + here))))
                .isEqualTo("404 settlement_not_found");
        assertThat(count("settlements WHERE trip_id = ? AND deleted_at IS NULL")).isEqualTo(1);
    }

    // ---- limits

    @Test
    void theLiveAndHistoricalLimitsRefuseANewPaymentButNotAReplay() throws Exception {
        var body = payment(1, owner, ana);
        paid(owner, body);
        seedPayments(ExpenseLimits.MAX_LIVE_SETTLEMENTS - 2, false);
        assertThat(statusOf(pay(owner, payment(2, owner, ana)))).as("the thousandth").isEqualTo(201);
        assertThat(outcome(pay(owner, payment(3, owner, ana)))).isEqualTo("409 settlement_limit_reached");
        assertThat(statusOf(pay(owner, body))).isEqualTo(200);

        jdbc.update("UPDATE settlements SET deleted_at = now(), deleted_by = ? WHERE trip_id = ?", owner, trip);
        seedPayments(ExpenseLimits.MAX_SETTLEMENT_RECORDS - ExpenseLimits.MAX_LIVE_SETTLEMENTS - 1, true);
        assertThat(statusOf(pay(owner, payment(4, owner, ana)))).as("the last record").isEqualTo(201);
        assertThat(outcome(pay(owner, payment(5, owner, ana)))).isEqualTo("409 settlement_limit_reached");
        assertThat(count("settlements WHERE trip_id = ?")).isEqualTo(ExpenseLimits.MAX_SETTLEMENT_RECORDS);
    }

    // ---- departure and deletion

    @Test
    void leavingKeepsTheHistoryAndDeletingTheTripTakesEverything() throws Exception {
        anaOwesBob();
        paid(ana, payment(100, ana, bob));
        assertThat(statusOf(send(ana, post(base() + "/leave")))).isEqualTo(204);
        assertThat(records()).hasSize(1);
        assertThat(person(summary(owner), ana).get("balanceMinor").asLong()).isEqualTo(-22_358);

        assertThat(statusOf(send(owner, delete(base())))).isEqualTo(204);
        for (String table : List.of("settlements", "expenses", "expense_shares", "trip_participants")) {
            assertThat(count(table + " WHERE trip_id = ?")).as(table).isZero();
        }
    }
}
