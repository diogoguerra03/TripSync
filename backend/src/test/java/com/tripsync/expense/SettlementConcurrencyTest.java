package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mockingDetails;

import com.tripsync.testsupport.TestDatabase;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/**
 * Settlement writes against each other and against the other changes of a trip, as in
 * {@link ExpenseConcurrencyTest}: another transaction holds the trip lock, makes its change and stays open until
 * every request is seen waiting for it.
 */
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
class SettlementConcurrencyTest extends ExpenseApiSupport {

    @MockitoSpyBean
    SettlementRepository records;

    private static final Runnable NOTHING = () -> { };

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
                try {
                    assertThat(release.await(30, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException e) {
                    throw new IllegalStateException(e);
                }
            }));
            if (!changed.await(30, TimeUnit.SECONDS)) {
                holder.get(1, TimeUnit.SECONDS);
            }
            List<Future<String>> answers = new ArrayList<>();
            for (Callable<String> request : requests) {
                answers.add(pool.submit(request));
            }
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0 "
                    + "AND query ILIKE '%FOR UPDATE%'", Integer.class) < requests.length) {
                for (Future<String> answer : answers) {
                    assertThat(answer.isDone()).as("a request did not wait for the trip lock").isFalse();
                }
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }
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

    @Test
    void identicalRecordingsAtOnceStoreOnePayment() throws Exception {
        var body = payment(100, ana, bob);

        List<String> results = whileHolding(NOTHING, () -> outcome(pay(ana, body)), () -> outcome(pay(ana, body)),
                () -> outcome(pay(ana, body)));

        assertThat(results).containsExactlyInAnyOrder("201", "200", "200");
        assertThat(count("settlements WHERE trip_id = ?")).isEqualTo(1);
    }

    @Test
    void differentRequestsWithOneKeyAtOnceStoreOne() throws Exception {
        var first = payment(100, ana, bob);
        var second = new LinkedHashMap<>(first);
        second.put("amountMinor", 200);

        assertThat(whileHolding(NOTHING, () -> outcome(pay(ana, first)), () -> outcome(pay(ana, second))))
                .containsExactlyInAnyOrder("201", "409 duplicate_key_mismatch");
        assertThat(count("settlements WHERE trip_id = ?")).isEqualTo(1);
    }

    @Test
    void ofTwoPaymentsThatBothCloseAFormerMembersDebtOnlyTheFirstIsRecorded() throws Exception {
        created(owner, expense(200, bob, ana, bob));
        leaveSql(ana);

        assertThat(whileHolding(NOTHING, () -> outcome(pay(owner, payment(100, ana, bob))),
                () -> outcome(pay(bob, payment(100, ana, bob)))))
                .containsExactlyInAnyOrder("201", "409 participant_not_eligible");
    }

    @Test
    void aRecordingWaitingBehindADepartureUsesTheMembershipAndBalancesAsTheyAre() throws Exception {
        // Bob is settled: once he has left he cannot be named.
        assertThat(whileHolding(() -> leaveSql(bob), () -> outcome(pay(ana, payment(5, ana, bob)))))
                .containsExactly("409 participant_not_eligible");
        // The caller removed meanwhile finds no trip.
        assertThat(whileHolding(() -> leaveSql(ana), () -> outcome(pay(ana, payment(5, ana, owner)))))
                .containsExactly("404");
        assertThat(count("settlements WHERE trip_id = ?")).isZero();
    }

    @Test
    void anExpenseChangeThatSettlesAFormerMemberIsSeenByTheWaitingRecording() throws Exception {
        UUID expense = created(owner, expense(200, bob, ana, bob));
        leaveSql(ana);

        assertThat(whileHolding(() -> jdbc.update(
                "UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE id = ?", owner, expense),
                () -> outcome(pay(owner, payment(100, ana, bob))))).containsExactly("409 participant_not_eligible");
    }

    @Test
    void aCurrencyChangeAndAFirstPaymentCannotBothHappen() throws Exception {
        assertThat(whileHolding(() -> jdbc.update("UPDATE trips SET currency = 'USD' WHERE id = ?", trip),
                () -> outcome(pay(ana, payment(5, ana, bob))))).containsExactly("409 currency_changed");
        jdbc.update("UPDATE trips SET currency = 'EUR' WHERE id = ?", trip);

        assertThat(whileHolding(() -> seedPayments(1, false), () -> outcome(settings(owner, "JPY", null))))
                .containsExactly("409 currency_locked");
    }

    @Test
    void aTripDeletedMeanwhileTakesTheRecordingOrDeletionWithIt() throws Exception {
        UUID id = paid(ana, payment(5, ana, bob));

        assertThat(whileHolding(() -> jdbc.update("DELETE FROM trips WHERE id = ?", trip),
                () -> outcome(pay(ana, payment(5, ana, bob))), () -> outcome(unpay(owner, id))))
                .containsExactly("404", "404");
    }

    @Test
    void ofTwoDeletionsAtOnceOneFindsNothing() throws Exception {
        UUID id = paid(ana, payment(5, ana, bob));

        assertThat(whileHolding(NOTHING, () -> outcome(unpay(ana, id)), () -> outcome(unpay(bob, id))))
                .containsExactlyInAnyOrder("204", "404 settlement_not_found");
    }

    @Test
    void aSummaryIsOfOneStateEvenWhenAPaymentCommitsWhileItIsBeingRead() throws Exception {
        created(owner, expense(200, bob, ana, bob));
        var before = summary(owner);
        var once = new AtomicInteger();
        // After whether anything was recorded has been read, before the payments are.
        doAnswer(invocation -> {
            if (once.getAndIncrement() == 0) {
                Thread other = new Thread(() -> seedPayments(1, false));
                other.start();
                other.join(20_000);
            }
            return mockingDetails(records).getMockCreationSettings().getDefaultAnswer().answer(invocation);
        }).when(records).live(any());

        var during = summary(owner);

        assertThat(once.get()).isEqualTo(1);
        assertThat(during).isEqualTo(before);
        var after = summary(owner);
        assertThat(after.get("settlementCount").asInt()).isEqualTo(1);
        assertThat(after.get("currencyLocked").asBoolean()).isTrue();
    }
}
