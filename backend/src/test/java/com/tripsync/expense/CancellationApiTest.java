package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mockingDetails;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.testsupport.TestDatabase;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/**
 * Cancellation of creations of unknown outcome, the late original, both orders of a creation against its
 * cancellation, the settings precondition and the confirmation of similar payments.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=4",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class CancellationApiTest extends ExpenseApiSupport {

    @MockitoSpyBean
    CancellationRepository cancellations;

    /** Both kinds behave alike. */
    enum Kind {
        EXPENSE("expenses", "expense_not_found"),
        SETTLEMENT("settlements", "settlement_not_found");

        final String path;
        final String gone;

        Kind(String path, String gone) {
            this.path = path;
            this.gone = gone;
        }
    }

    private Map<String, Object> body(Kind kind) {
        return kind == Kind.EXPENSE ? expense(100, ana, ana, bob) : payment(100, ana, bob);
    }

    private ResultActions submit(Kind kind, UUID as, Map<String, Object> body) throws Exception {
        return kind == Kind.EXPENSE ? create(as, body) : pay(as, body);
    }

    private ResultActions cancel(Kind kind, UUID as, Object key) throws Exception {
        return send(as, post(base() + "/" + kind.path + "/cancellations"), "{\"clientKey\":\"" + key + "\"}");
    }

    private String cancelled(Kind kind, UUID as, Object key) throws Exception {
        ResultActions result = cancel(kind, as, key);
        assertThat(statusOf(result)).isEqualTo(200);
        return json(result).get("outcome").asString();
    }

    private int records(Kind kind) {
        return count(kind.path + " WHERE trip_id = ?");
    }

    private int tombstones() {
        return count("creation_cancellations WHERE trip_id = ?");
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void aCancelledKeyIsNeverRecordedAndCancellingAgainSaysTheSame(Kind kind) throws Exception {
        var body = body(kind);
        Object key = body.get("clientKey");

        assertThat(cancelled(kind, ana, key)).isEqualTo("CANCELLED");
        assertThat(cancelled(kind, ana, key)).isEqualTo("CANCELLED");

        assertThat(outcome(submit(kind, ana, body))).isEqualTo("409 creation_cancelled");
        assertThat(records(kind)).isZero();
        assertThat(tombstones()).isEqualTo(1);
        // The key is this account's and this kind's alone.
        assertThat(statusOf(submit(kind, bob, body))).isEqualTo(201);
        Kind other = kind == Kind.EXPENSE ? Kind.SETTLEMENT : Kind.EXPENSE;
        var sameKey = body(other);
        sameKey.put("clientKey", key);
        assertThat(statusOf(submit(other, ana, sameKey))).isEqualTo(201);
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void aRecordedCreationIsAnsweredAsRecordedOrDeletedAndNothingIsCancelled(Kind kind) throws Exception {
        var body = body(kind);
        Object key = body.get("clientKey");
        String id = json(submit(kind, ana, body)).get("id").asString();

        JsonNode recorded = json(cancel(kind, ana, key));
        assertThat(recorded.get("outcome").asString()).isEqualTo("RECORDED");
        assertThat(recorded.get("id").asString()).isEqualTo(id);
        assertThat(statusOf(submit(kind, ana, body))).as("the replay stays").isEqualTo(200);

        if (kind == Kind.EXPENSE) {
            remove(owner, UUID.fromString(id));
        } else {
            unpay(owner, UUID.fromString(id));
        }
        assertThat(cancelled(kind, ana, key)).isEqualTo("DELETED");
        assertThat(outcome(submit(kind, ana, body))).isEqualTo("404 " + kind.gone);
        assertThat(tombstones()).isZero();
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void onlyACurrentMemberCancelsAndRejoiningAllowsItAgain(Kind kind) throws Exception {
        Object key = UUID.randomUUID();
        assertThat(statusOf(cancel(kind, outsider, key))).isEqualTo(404);
        leaveSql(ana);
        assertThat(statusOf(cancel(kind, ana, key))).isEqualTo(404);
        assertThat(tombstones()).isZero();

        join(trip, ana);
        assertThat(cancelled(kind, ana, key)).isEqualTo("CANCELLED");
        assertThat(statusOf(send(ana, post(base() + "/" + kind.path + "/cancellations"), "{\"clientKey\":\"no\"}")))
                .isEqualTo(400);
    }

    @Test
    void atCapacityNothingNewIsCancelledButEarlierAnswersStand() throws Exception {
        Object old = UUID.randomUUID();
        cancelled(Kind.EXPENSE, ana, old);
        jdbc.update("INSERT INTO creation_cancellations (trip_id, created_by, kind, client_key) "
                + "SELECT ?, ?, 'EXPENSE', gen_random_uuid() FROM generate_series(1, 499)", trip, ana);
        var recorded = expense(5, ana, ana);
        created(ana, recorded);
        var refused = expense(5, ana, ana);

        assertThat(outcome(cancel(Kind.EXPENSE, ana, refused.get("clientKey"))))
                .isEqualTo("409 cancellation_limit_reached");
        assertThat(cancelled(Kind.EXPENSE, ana, old)).isEqualTo("CANCELLED");
        assertThat(cancelled(Kind.EXPENSE, ana, recorded.get("clientKey"))).isEqualTo("RECORDED");
        assertThat(cancelled(Kind.SETTLEMENT, ana, UUID.randomUUID())).isEqualTo("CANCELLED");
        assertThat(cancelled(Kind.EXPENSE, bob, UUID.randomUUID())).isEqualTo("CANCELLED");
        // What could not be cancelled was not decided: it can still be recorded.
        assertThat(statusOf(create(ana, refused))).isEqualTo(201);
    }

    @Test
    void deletingTheTripTakesItsCancellations() throws Exception {
        cancelled(Kind.EXPENSE, ana, UUID.randomUUID());

        jdbc.update("DELETE FROM trips WHERE id = ?", trip);

        assertThat(count("creation_cancellations WHERE trip_id = ?")).isZero();
    }

    // ---- both orders, decided by pausing the first inside its transaction, with the trip lock held

    /**
     * Runs {@code first} until it reaches the tombstone table (lock held), then {@code second}, waits until the
     * second is seen waiting for the lock, and lets the first finish.
     */
    private List<String> inOrder(boolean pauseAtInsert, java.util.concurrent.Callable<String> first,
            java.util.concurrent.Callable<String> second) throws Exception {
        var reached = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var once = new AtomicBoolean();
        var pause = doAnswer(invocation -> {
            if (once.compareAndSet(false, true)) {
                reached.countDown();
                assertThat(release.await(30, TimeUnit.SECONDS)).isTrue();
            }
            return mockingDetails(cancellations).getMockCreationSettings().getDefaultAnswer().answer(invocation);
        }).when(cancellations);
        if (pauseAtInsert) {
            pause.insert(any(), any(), any(), any());
        } else {
            pause.exists(any(), any(), any(), any());
        }
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<String> one = pool.submit(first);
            assertThat(reached.await(30, TimeUnit.SECONDS)).isTrue();
            Future<String> two = pool.submit(second);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0 "
                    + "AND query ILIKE '%FOR UPDATE%'", Integer.class) < 1) {
                assertThat(two.isDone()).as("the second did not wait for the trip lock").isFalse();
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }
            release.countDown();
            List<String> results = new ArrayList<>();
            results.add(one.get(30, TimeUnit.SECONDS));
            results.add(two.get(30, TimeUnit.SECONDS));
            return results;
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
        }
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void aCreationArrivingWhileItsCancellationIsUnderWayIsRefused(Kind kind) throws Exception {
        var body = body(kind);

        List<String> results = inOrder(true, () -> cancelled(kind, ana, body.get("clientKey")),
                () -> outcome(submit(kind, ana, body)));

        assertThat(results).containsExactly("CANCELLED", "409 creation_cancelled");
        assertThat(records(kind)).isZero();
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void aCancellationArrivingWhileItsCreationIsUnderWayFindsItRecorded(Kind kind) throws Exception {
        var body = body(kind);

        List<String> results = inOrder(false, () -> outcome(submit(kind, ana, body)),
                () -> cancelled(kind, ana, body.get("clientKey")));

        assertThat(results).containsExactly("201", "RECORDED");
        assertThat(records(kind)).isEqualTo(1);
        assertThat(tombstones()).isZero();
    }

    // ---- settings precondition

    @Test
    void staleSettingsAreRefusedAndTheSameValuesAreAlwaysAccepted() throws Exception {
        assertThat(statusOf(settingsSeeing(owner, "EUR", 500L, "EUR", null))).isEqualTo(200);

        assertThat(outcome(settingsSeeing(owner, "EUR", 900L, "EUR", null))).isEqualTo("409 settings_changed");
        assertThat(outcome(settingsSeeing(owner, "USD", 500L, "USD", 500L))).isEqualTo("409 settings_changed");
        assertThat(statusOf(settingsSeeing(owner, "EUR", 500L, "EUR", null))).as("a repeat").isEqualTo(200);
        assertThat(summary(owner).get("budgetMinor").asLong()).isEqualTo(500);
        assertThat(statusOf(settingsSeeing(owner, "EUR", null, "EUR", 500L))).isEqualTo(200);
        assertThat(summary(owner).get("budgetMinor").isNull()).isTrue();
        assertThat(statusOf(settingsSeeing(ana, "EUR", 5L, "EUR", null))).isEqualTo(403);
    }

    @Test
    void ofTwoSettingsWritesFromTheSameViewOnlyTheFirstHappens() throws Exception {
        var reached = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            // Somebody holds the trip lock while both writes arrive.
            Future<?> holder = pool.submit(() -> tx.executeWithoutResult(status -> {
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                reached.countDown();
                try {
                    assertThat(release.await(30, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException e) {
                    throw new IllegalStateException(e);
                }
            }));
            assertThat(reached.await(30, TimeUnit.SECONDS)).isTrue();
            Future<String> one = pool.submit(() -> outcome(settingsSeeing(owner, "EUR", 500L, "EUR", null)));
            Future<String> two = pool.submit(() -> outcome(settingsSeeing(owner, "EUR", 900L, "EUR", null)));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock' AND query ILIKE '%FOR UPDATE%'", Integer.class) < 2) {
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }
            release.countDown();
            holder.get(30, TimeUnit.SECONDS);
            assertThat(List.of(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder("200", "409 settings_changed");
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
        }
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void cancellingInOneTripLeavesTheSameKeyFreeInAnother(Kind kind) throws Exception {
        var body = body(kind);
        cancelled(kind, owner, body.get("clientKey"));
        UUID here = trip;
        trip = trip(owner);
        join(trip, ana);
        join(trip, bob);
        prepare(owner).get("items").forEach(item -> ids.put(UUID.fromString(item.get("userId").asString()),
                UUID.fromString(item.get("participantId").asString())));
        var there = body(kind);
        there.put("clientKey", body.get("clientKey"));

        assertThat(statusOf(submit(kind, owner, there))).isEqualTo(201);
        trip = here;
    }

    // ---- similar payments

    private Map<String, Object> on(String date, Map<String, Object> body) {
        body.put("date", date);
        return body;
    }

    @Test
    void aSimilarPaymentNeedsEveryLiveOneNamedWhoeverRecordedIt() throws Exception {
        UUID first = paid(ana, payment(100, ana, bob));
        // Other amount, other direction, other people or two days apart: not similar.
        paid(ana, payment(101, ana, bob));
        paid(ana, payment(100, bob, ana));
        paid(owner, payment(100, owner, bob));
        paid(ana, on("2027-05-06", payment(100, ana, bob)));

        for (String date : List.of("2027-05-02", "2027-05-03", "2027-05-04")) {
            JsonNode refused = json(pay(bob, on(date, payment(100, ana, bob))));
            assertThat(refused.get("code").asString()).as(date).isEqualTo("similar_settlement");
            assertThat(refused.get("similarIds")).hasSize(1);
            assertThat(refused.get("similarIds").get(0).asString()).isEqualTo(first.toString());
        }

        var repeated = payment(100, ana, bob);
        repeated.put("confirmedSimilarIds", List.of(first.toString()));
        UUID second = paid(bob, repeated);

        // The one added since is not covered by what was confirmed before.
        var third = payment(100, ana, bob);
        third.put("confirmedSimilarIds", List.of(first.toString(), UUID.randomUUID().toString()));
        JsonNode refused = json(pay(ana, third));
        assertThat(refused.get("similarIds").get(0).asString()).isEqualTo(second.toString());

        // Replays are answered before the check, whatever is confirmed.
        repeated.remove("confirmedSimilarIds");
        assertThat(statusOf(pay(bob, repeated))).isEqualTo(200);

        // A deleted record is not similar to anything.
        unpay(owner, first);
        unpay(owner, second);
        assertThat(statusOf(pay(ana, payment(100, ana, bob)))).isEqualTo(201);
    }

    @Test
    void ofTwoPeopleRecordingTheSamePaymentAtOnceOnlyOneIsStoredUnconfirmed() throws Exception {
        var mine = payment(100, ana, bob);
        var theirs = payment(100, ana, bob);

        List<String> results = inOrder(false, () -> outcome(pay(ana, mine)), () -> outcome(pay(bob, theirs)));

        assertThat(results).containsExactly("201", "409 similar_settlement");
        assertThat(records(Kind.SETTLEMENT)).isEqualTo(1);
    }
}
