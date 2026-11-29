package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mockingDetails;

import com.tripsync.testsupport.TestDatabase;
import java.util.ArrayList;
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
import org.mockito.invocation.InvocationOnMock;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import tools.jackson.databind.JsonNode;

/**
 * Money writes against each other and against membership and trip changes, and reads while something commits. The
 * waiting tests are deterministic: another transaction holds the trip lock, makes its change and stays open; as
 * many sessions as there are requests are seen blocked in a FOR UPDATE (directly or queued behind each other; nothing
 * else uses this database), and only then does it commit.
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
class ExpenseConcurrencyTest extends ExpenseApiSupport {

    @MockitoSpyBean
    ExpenseRepository expenses;

    /** Runs the requests while a transaction that holds the trip row has made {@code change}; then commits it. */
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
                holder.get(1, TimeUnit.SECONDS); // report why the change failed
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

    private static final Runnable NOTHING = () -> { };

    @Test
    void identicalCreationsAtOnceStoreOneExpense() throws Exception {
        var body = expense(100, ana, ana, bob);

        List<String> results = whileHolding(NOTHING, () -> outcome(create(ana, body)),
                () -> outcome(create(ana, body)), () -> outcome(create(ana, body)));

        assertThat(results).containsExactlyInAnyOrder("201", "200", "200");
        assertThat(count("expenses WHERE trip_id = ?")).isEqualTo(1);
        assertThat(count("expense_shares WHERE trip_id = ?")).isEqualTo(2);
    }

    @Test
    void differentRequestsWithOneKeyAtOnceStoreOneAndRefuseTheOther() throws Exception {
        var first = expense(100, ana, ana);
        var second = new java.util.LinkedHashMap<>(first);
        second.put("amountMinor", 200);

        List<String> results = whileHolding(NOTHING, () -> outcome(create(ana, first)),
                () -> outcome(create(ana, second)));

        assertThat(results).containsExactlyInAnyOrder("201", "409 duplicate_key_mismatch");
        assertThat(count("expenses WHERE trip_id = ?")).isEqualTo(1);
    }

    @Test
    void preparingTwiceAtOnceMakesOneIdentityEach() throws Exception {
        join(trip, user("Late"));

        List<String> results = whileHolding(NOTHING, () -> prepare(owner).toString(), () -> prepare(ana).toString());

        assertThat(results.get(0)).isEqualTo(results.get(1));
        assertThat(count("trip_participants WHERE trip_id = ?")).isEqualTo(4);
    }

    @Test
    void aCreationWaitingBehindADepartureOrADeletionDoesNotHappen() throws Exception {
        var body = expense(100, ana, ana, bob);

        assertThat(whileHolding(() -> leaveSql(bob), () -> outcome(create(ana, body))))
                .containsExactly("409 participant_not_eligible");
        assertThat(whileHolding(() -> leaveSql(ana), () -> outcome(create(ana, expense(1, owner, owner)))))
                .as("the creator removed").containsExactly("404");
        assertThat(count("expenses WHERE trip_id = ?")).isZero();
        assertThat(whileHolding(() -> jdbc.update("DELETE FROM trips WHERE id = ?", trip),
                () -> outcome(create(owner, expense(1, owner, owner))))).containsExactly("404");
    }

    @Test
    void aCurrencyChangeAndAFirstExpenseCannotBothHappen() throws Exception {
        assertThat(whileHolding(() -> jdbc.update("UPDATE trips SET currency = 'USD' WHERE id = ?", trip),
                () -> outcome(create(ana, expense(100, ana, ana))))).containsExactly("409 currency_changed");
        assertThat(count("expenses WHERE trip_id = ?")).isZero();
        jdbc.update("UPDATE trips SET currency = 'EUR' WHERE id = ?", trip);

        assertThat(whileHolding(() -> seed(1, false), () -> outcome(settings(owner, "JPY", null))))
                .containsExactly("409 currency_locked");
        assertThat(jdbc.queryForObject("SELECT currency FROM trips WHERE id = ?", String.class, trip))
                .isEqualTo("EUR");
    }

    @Test
    void ofTwoEditsAtOnceOneIsStaleAndADeletionWinsOverAnEdit() throws Exception {
        UUID id = created(ana, expense(100, ana, ana));

        assertThat(whileHolding(NOTHING, () -> outcome(replace(ana, id, 0, expense(1, ana, ana))),
                () -> outcome(replace(owner, id, 0, expense(2, ana, ana)))))
                .containsExactlyInAnyOrder("200", "409 expense_changed");

        assertThat(whileHolding(() -> jdbc.update("UPDATE expenses SET version = version + 1 WHERE id = ?", id),
                () -> outcome(remove(ana, id)))).as("a delete takes no version").containsExactly("204");

        UUID second = created(ana, expense(100, ana, ana));
        assertThat(whileHolding(() -> jdbc.update(
                "UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE id = ?", owner, second),
                () -> outcome(replace(ana, second, 0, expense(1, ana, ana)))))
                .containsExactly("404 expense_not_found");
    }

    @Test
    void aChangeWaitingBehindAnOwnershipTransferUsesTheNewRoles() throws Exception {
        UUID byBob = created(bob, expense(100, bob, bob));

        List<String> results = whileHolding(() -> {
            jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND user_id = ?", trip, owner);
            jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?", trip, ana);
            jdbc.update("UPDATE trips SET owner_id = ? WHERE id = ?", ana, trip);
        }, () -> outcome(remove(owner, byBob)), () -> outcome(settings(owner, "EUR", 5L)));

        assertThat(results).containsExactly("403", "403");
        assertThat(jdbc.queryForObject("SELECT deleted_at FROM expenses WHERE id = ?", Object.class, byBob)).isNull();
    }

    // ---- reads see one state

    /** Commits, on another connection, a new member with an identity, an expense of theirs, and a departure. */
    private void commitElsewhere() {
        var failure = new ArrayList<Throwable>();
        Thread other = new Thread(() -> {
            try {
                UUID late = user("Late");
                join(trip, late);
                UUID identity = UUID.randomUUID();
                tx.executeWithoutResult(status -> {
                    jdbc.update("INSERT INTO trip_participants (id, trip_id, user_id) VALUES (?, ?, ?)", identity,
                            trip, late);
                    UUID expense = UUID.randomUUID();
                    jdbc.update("INSERT INTO expenses (id, trip_id, currency, description, category, amount_minor, "
                            + "expense_date, payer_id, split_method, created_by, client_key, create_fingerprint) "
                            + "VALUES (?, ?, 'EUR', 'Late', 'SHOPPING', 500, date '2027-05-02', ?, 'EQUAL', ?, "
                            + "gen_random_uuid(), repeat('0', 64))", expense, trip, identity, late);
                    jdbc.update("INSERT INTO expense_shares VALUES (?, ?, ?, 500)", expense, trip, ids.get(owner));
                });
                leaveSql(bob);
            } catch (Throwable e) {
                failure.add(e);
            }
        });
        other.start();
        try {
            other.join(20_000);
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
        assertThat(other.isAlive()).isFalse();
        assertThat(failure).isEmpty();
    }

    private static Object real(Object spy, InvocationOnMock invocation) throws Throwable {
        return mockingDetails(spy).getMockCreationSettings().getDefaultAnswer().answer(invocation);
    }

    @Test
    void aSummaryIsOfOneStateEvenWhenSomethingCommitsWhileItIsBeingRead() throws Exception {
        created(ana, expense(100, ana, ana, bob));
        JsonNode before = summary(owner);
        var once = new AtomicInteger();
        // After the people have been read, before the expenses are.
        doAnswer(invocation -> {
            if (once.getAndIncrement() == 0) {
                commitElsewhere();
            }
            return real(expenses, invocation);
        }).when(expenses).ledger(any());

        JsonNode during = summary(owner);

        assertThat(once.get()).isEqualTo(1);
        assertThat(during).isEqualTo(before);
        JsonNode after = summary(owner);
        assertThat(after.get("totalSpentMinor").asLong()).isEqualTo(600);
        assertThat(after.get("participants").size()).isEqualTo(4);
    }

    @Test
    void aListIsOfOneStateEvenWhenSomethingCommitsWhileItIsBeingRead() throws Exception {
        created(ana, expense(100, ana, ana, bob));
        UUID id = UUID.fromString(json(list(owner)).get("items").get(0).get("id").asString());
        JsonNode before = json(list(owner));
        var once = new AtomicInteger();
        // After the expenses have been read, before their shares are: replace the shares.
        doAnswer(invocation -> {
            if (once.getAndIncrement() == 0) {
                Thread other = new Thread(() -> tx.executeWithoutResult(status -> {
                    jdbc.update("DELETE FROM expense_shares WHERE expense_id = ?", id);
                    jdbc.update("INSERT INTO expense_shares VALUES (?, ?, ?, 100)", id, trip, ids.get(owner));
                }));
                other.start();
                other.join(20_000);
            }
            return real(expenses, invocation);
        }).when(expenses).liveShares(any());

        JsonNode during = json(list(owner));

        assertThat(once.get()).isEqualTo(1);
        assertThat(during).isEqualTo(before);
        assertThat(json(list(owner)).get("items").get(0).get("shares").size()).isEqualTo(1);
    }
}
