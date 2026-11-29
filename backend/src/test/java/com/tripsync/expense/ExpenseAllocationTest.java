package com.tripsync.expense;

import static com.tripsync.expense.ExpenseSchema.insertExpense;
import static com.tripsync.expense.ExpenseSchema.insertShare;
import static com.tripsync.expense.ExpenseSchema.run;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;

/**
 * V12's allocation triggers, with direct SQL on a throwaway schema: at commit an expense has 1 to 50 shares adding
 * up to its amount, also when two transactions change it at once.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class ExpenseAllocationTest {

    private static final String CONSTRAINT = "expense_allocation_check";

    private ScratchSchema s;
    private Connection c;
    private UUID owner;
    private UUID trip;
    private final List<UUID> people = new ArrayList<>();

    @BeforeEach
    void aTripWithFiftyTwoParticipants() throws Exception {
        s = ScratchSchema.create("v12_scratch_");
        s.flyway("12").migrate();
        c = s.connection();
        owner = ExpenseSchema.user(s);
        trip = ExpenseSchema.trip(s, owner);
        people.add(ExpenseSchema.participant(s, trip, owner));
        for (int i = 1; i < 52; i++) {
            people.add(ExpenseSchema.guest(s, trip, "G" + i));
        }
    }

    @AfterEach
    void drop() throws Exception {
        s.close();
    }

    private interface Work {
        void on(Connection connection) throws Exception;
    }

    private void transaction(Work work) throws Exception {
        c.setAutoCommit(false);
        try {
            work.on(c);
            c.commit();
        } finally {
            c.rollback();
            c.setAutoCommit(true);
        }
    }

    private void refusedAtCommit(Work work) {
        assertThatThrownBy(() -> transaction(work)).isInstanceOf(SQLException.class)
                .hasMessageContaining(CONSTRAINT);
    }

    /** A committed expense with these shares, for the first participants. */
    private UUID expense(long... shares) throws Exception {
        UUID id = UUID.randomUUID();
        transaction(t -> {
            long total = 0;
            for (long share : shares) {
                total += share;
            }
            insertExpense(t, id, trip, people.get(0), owner, total);
            for (int i = 0; i < shares.length; i++) {
                insertShare(t, id, trip, people.get(i), shares[i]);
            }
        });
        return id;
    }

    private List<Object> state() throws Exception {
        return List.of(s.query("SELECT * FROM expenses ORDER BY id"),
                s.query("SELECT * FROM expense_shares ORDER BY expense_id, participant_id"));
    }

    private void setShare(Connection t, UUID expense, int person, long amount) throws Exception {
        run(t, "UPDATE expense_shares SET share_minor = ? WHERE expense_id = ? AND participant_id = ?", amount,
                expense, people.get(person));
    }

    @Test
    void theCheckWaitsForTheCommitAndRefusesAnExpenseWithoutMatchingShares() throws Exception {
        expense(60, 40);
        var before = state();

        refusedAtCommit(t -> insertExpense(t, UUID.randomUUID(), trip, people.get(0), owner, 100));
        // On its own, a statement is its own transaction.
        assertThatThrownBy(() -> insertExpense(c, UUID.randomUUID(), trip, people.get(0), owner, 100))
                .isInstanceOf(SQLException.class).hasMessageContaining(CONSTRAINT);
        for (long share : new long[] {99, 101}) {
            refusedAtCommit(t -> {
                UUID id = UUID.randomUUID();
                insertExpense(t, id, trip, people.get(0), owner, 100);
                insertShare(t, id, trip, people.get(0), share);
            });
        }

        assertThat(state()).isEqualTo(before);
    }

    @Test
    void anyChangeThatLeavesTheSharesAndTheAmountApartIsRefused() throws Exception {
        UUID id = expense(60, 40);
        var before = state();

        refusedAtCommit(t -> run(t, "UPDATE expenses SET amount_minor = 101 WHERE id = ?", id));
        refusedAtCommit(t -> setShare(t, id, 0, 61));
        refusedAtCommit(t -> run(t, "DELETE FROM expense_shares WHERE expense_id = ? AND participant_id = ?", id,
                people.get(1)));
        refusedAtCommit(t -> run(t, "DELETE FROM expense_shares WHERE expense_id = ?", id));
        refusedAtCommit(t -> insertShare(t, id, trip, people.get(2), 1));
        assertThatThrownBy(() -> run(c, "TRUNCATE expense_shares")).isInstanceOf(SQLException.class)
                .hasMessageContaining("cannot be truncated");

        assertThat(state()).isEqualTo(before);
    }

    @Test
    void theAmountAndAllTheSharesCanBeReplacedInOneTransaction() throws Exception {
        UUID id = expense(60, 40);

        transaction(t -> {
            run(t, "UPDATE expenses SET amount_minor = 7 WHERE id = ?", id);
            run(t, "DELETE FROM expense_shares WHERE expense_id = ?", id);
            insertShare(t, id, trip, people.get(2), 3);
            insertShare(t, id, trip, people.get(3), 4);
        });

        assertThat(s.count("expense_shares WHERE share_minor IN (3, 4)")).isEqualTo(2);
        assertThat(s.count("expense_shares")).isEqualTo(2);
    }

    @Test
    void movingAShareChecksBothExpenses() throws Exception {
        UUID from = expense(60, 40);
        UUID to = expense(5);

        // The target would add up (its amount is raised), the source would not.
        refusedAtCommit(t -> {
            run(t, "UPDATE expenses SET amount_minor = 45 WHERE id = ?", to);
            run(t, "UPDATE expense_shares SET expense_id = ? WHERE expense_id = ? AND participant_id = ?", to, from,
                    people.get(1));
        });
        // And the other way round.
        refusedAtCommit(t -> {
            run(t, "UPDATE expenses SET amount_minor = 60 WHERE id = ?", from);
            run(t, "UPDATE expense_shares SET expense_id = ? WHERE expense_id = ? AND participant_id = ?", to, from,
                    people.get(1));
        });
    }

    @Test
    void theLargestAmountAndShareAreAccepted() throws Exception {
        expense(ExpenseLimits.MAX_AMOUNT);

        assertThat(s.count("expense_shares WHERE share_minor = " + ExpenseLimits.MAX_AMOUNT)).isEqualTo(1);
    }

    @Test
    void fiftySharesAreTheMost() throws Exception {
        long[] fifty = new long[50];
        java.util.Arrays.fill(fifty, 2);
        UUID id = expense(fifty);

        refusedAtCommit(t -> {
            setShare(t, id, 0, 1);
            insertShare(t, id, trip, people.get(50), 1);
        });
    }

    @Test
    void aSoftDeletedExpenseKeepsItsSharesAndIsHeldToTheSameRule() throws Exception {
        UUID id = expense(60, 40);

        transaction(t -> run(t, "UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE id = ?", owner, id));

        assertThat(s.count("expense_shares")).isEqualTo(2);
        refusedAtCommit(t -> setShare(t, id, 0, 1));
    }

    @Test
    void deletingAnExpenseOrItsTripHasNothingLeftToCheck() throws Exception {
        UUID id = expense(60, 40);
        expense(5);

        run(c, "DELETE FROM expenses WHERE id = ?", id);
        assertThat(s.count("expense_shares")).isEqualTo(1);
        run(c, "DELETE FROM trips WHERE id = ?", trip);

        assertThat(s.count("expense_shares")).isZero();
        assertThat(s.count("trip_participants")).isZero();
    }

    @Test
    void writesUnderAStricterIsolationAreRefused() throws Exception {
        UUID id = expense(60, 40);

        for (int level : new int[] {Connection.TRANSACTION_REPEATABLE_READ, Connection.TRANSACTION_SERIALIZABLE}) {
            try (Connection strict = s.newConnection()) {
                strict.setTransactionIsolation(level);
                strict.setAutoCommit(false);
                setShare(strict, id, 0, 50);
                setShare(strict, id, 1, 50);
                assertThatThrownBy(strict::commit).isInstanceOf(SQLException.class)
                        .hasMessageContaining("READ COMMITTED");
            }
        }
    }

    /**
     * Two transactions that are each consistent with what they see, and not together: both take one unit from a
     * different share and give it to a different new participant, which would make 51 shares. The first has run
     * its check and not committed yet; the second's commit has to wait for it, and then sees it.
     */
    @Test
    void aConcurrentChangeWaitsForTheOtherAndIsCheckedAgainstIt() throws Exception {
        long[] fortyNine = new long[49];
        java.util.Arrays.fill(fortyNine, 2);
        UUID id = expense(fortyNine);
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try (Connection first = s.newConnection(); Connection second = s.newConnection()) {
            // A stronger lock in the trigger would make the first wait for the second: fail then, do not hang.
            run(first, "SET lock_timeout = '10s'");
            run(second, "SET lock_timeout = '10s'");
            first.setAutoCommit(false);
            second.setAutoCommit(false);
            setShare(first, id, 0, 1);
            insertShare(first, id, trip, people.get(49), 1);
            setShare(second, id, 1, 1);
            insertShare(second, id, trip, people.get(50), 1);
            int firstPid = pid(first);
            int secondPid = pid(second);

            run(first, "SET CONSTRAINTS ALL IMMEDIATE"); // checked now: it holds the expense until it commits
            Future<?> committing = pool.submit(() -> {
                second.commit();
                return null;
            });
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (s.count("pg_stat_activity WHERE pid = " + secondPid + " AND " + firstPid
                    + " = ANY(pg_blocking_pids(pid))") == 0) {
                assertThat(committing.isDone()).as("the second commit did not wait").isFalse();
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }
            first.commit();

            assertThatThrownBy(() -> committing.get(20, TimeUnit.SECONDS)).hasMessageContaining(CONSTRAINT);
        } finally {
            pool.shutdownNow();
        }
        assertThat(s.count("expense_shares")).isEqualTo(50);
    }

    private static int pid(Connection connection) throws Exception {
        try (var st = connection.createStatement(); var rs = st.executeQuery("SELECT pg_backend_pid()")) {
            rs.next();
            return rs.getInt(1);
        }
    }
}
