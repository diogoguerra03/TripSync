package com.tripsync.expense;

import static com.tripsync.expense.ExpenseSchema.expense;
import static com.tripsync.expense.ExpenseSchema.participant;
import static com.tripsync.expense.ExpenseSchema.trip;
import static com.tripsync.expense.ExpenseSchema.user;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;

/** V14 (cancellation tombstones) on throwaway schemas: the upgrade from V13 with data, and what it refuses. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class CancellationMigrationTest {

    private static void cancel(ScratchSchema s, UUID trip, UUID by, String kind, UUID key) throws Exception {
        s.exec("INSERT INTO creation_cancellations (trip_id, created_by, kind, client_key) VALUES (?, ?, ?, ?)",
                trip, by, kind, key);
    }

    private static void settlement(ScratchSchema s, UUID trip, UUID from, UUID to, UUID by, UUID key)
            throws Exception {
        s.exec("INSERT INTO settlements (trip_id, currency, from_participant_id, to_participant_id, amount_minor, "
                + "paid_on, created_by, client_key, create_fingerprint) "
                + "VALUES (?, 'EUR', ?, ?, 5, date '2027-05-02', ?, ?, ?)", trip, from, to, by, key,
                ExpenseSchema.FINGERPRINT);
    }

    @Test
    void v14UpgradesAV13DatabaseLeavingItsFinancialRecordsAlone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v14_scratch_")) {
            assertThat(s.flyway("13").migrate().migrationsExecuted).isEqualTo(13);
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID payer = participant(s, trip, owner);
            UUID other = participant(s, trip, user(s));
            expense(s, trip, payer, owner, 100);
            settlement(s, trip, payer, other, owner, UUID.randomUUID());
            List<String> reads = List.of("SELECT * FROM trips", "SELECT * FROM expenses",
                    "SELECT * FROM expense_shares", "SELECT * FROM settlements");
            var before = new java.util.ArrayList<>();
            for (String read : reads) {
                before.add(s.query(read));
            }

            assertThat(s.flyway("14").migrate().migrationsExecuted).isEqualTo(1);
            s.flyway("14").validate();

            var after = new java.util.ArrayList<>();
            for (String read : reads) {
                after.add(s.query(read));
            }
            assertThat(after).isEqualTo(before);
            assertThat(s.count("creation_cancellations")).isZero();
        }
    }

    private static final String INSERT_SETTLEMENT = "INSERT INTO settlements (trip_id, currency, "
            + "from_participant_id, to_participant_id, amount_minor, paid_on, created_by, client_key, "
            + "create_fingerprint) VALUES (?, 'EUR', ?, ?, 5, date '2027-05-02', ?, ?, ?)";

    /**
     * An instance from before V14 takes the trip lock and inserts, knowing nothing of tombstones, while a
     * cancellation of the same key is still uncommitted. The lock makes it wait; the trigger, a new statement under
     * READ COMMITTED, then sees the tombstone.
     */
    @Test
    void anOlderInstanceWaitingForTheTripLockIsRefusedByTheTombstoneCommittedMeanwhile() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v14_scratch_")) {
            s.flyway("14").migrate();
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID payer = participant(s, trip, owner);
            UUID other = participant(s, trip, user(s));
            UUID key = UUID.randomUUID();
            ExecutorService pool = Executors.newSingleThreadExecutor();
            try (var cancelling = s.newConnection(); var older = s.newConnection()) {
                cancelling.setAutoCommit(false);
                older.setAutoCommit(false);
                int pid;
                try (var rs = older.createStatement().executeQuery("SELECT pg_backend_pid()")) {
                    rs.next();
                    pid = rs.getInt(1);
                }
                ExpenseSchema.run(cancelling, "SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                ExpenseSchema.run(cancelling, "INSERT INTO creation_cancellations (trip_id, created_by, kind, "
                        + "client_key) VALUES (?, ?, 'SETTLEMENT', ?)", trip, owner, key);

                Future<?> creation = pool.submit(() -> {
                    ExpenseSchema.run(older, "SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                    ExpenseSchema.run(older, INSERT_SETTLEMENT, trip, payer, other, owner, key,
                            ExpenseSchema.FINGERPRINT);
                    older.commit();
                    return null;
                });
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
                while (s.count("pg_stat_activity WHERE pid = " + pid + " AND wait_event_type = 'Lock'") == 0) {
                    assertThat(creation.isDone()).as("the older instance did not wait").isFalse();
                    assertThat(System.nanoTime()).isLessThan(deadline);
                    Thread.sleep(10);
                }
                cancelling.commit();

                assertThatThrownBy(() -> creation.get(30, TimeUnit.SECONDS)).hasMessageContaining("creation_cancelled");
                older.rollback();
                assertThat(s.count("settlements")).isZero();
            } finally {
                pool.shutdownNow();
            }
        }
    }

    /** The limit of the trigger: it takes no lock itself, so every writer of these tables has to take the trip's. */
    @Test
    void theTriggerAloneDoesNotSeeAnUncommittedTombstone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v14_scratch_")) {
            s.flyway("14").migrate();
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID payer = participant(s, trip, owner);
            UUID other = participant(s, trip, user(s));
            UUID key = UUID.randomUUID();
            try (var cancelling = s.newConnection()) {
                cancelling.setAutoCommit(false);
                ExpenseSchema.run(cancelling, "INSERT INTO creation_cancellations (trip_id, created_by, kind, "
                        + "client_key) VALUES (?, ?, 'SETTLEMENT', ?)", trip, owner, key);

                s.exec(INSERT_SETTLEMENT, trip, payer, other, owner, key, ExpenseSchema.FINGERPRINT);

                cancelling.rollback();
                assertThat(s.count("settlements")).isEqualTo(1);
            }
        }
    }

    /** What protects the promise from an instance that does not look at the table. */
    @Test
    void theDatabaseRefusesARecordWhoseKeyIsCancelledForThatTripAccountAndKindOnly() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v14_scratch_")) {
            s.flyway("14").migrate();
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID payer = participant(s, trip, owner);
            UUID other = participant(s, trip, user(s));
            UUID key = UUID.randomUUID();
            cancel(s, trip, owner, "SETTLEMENT", key);

            assertThatThrownBy(() -> settlement(s, trip, payer, other, owner, key))
                    .isInstanceOf(SQLException.class).hasMessageContaining("creation_cancelled");
            // The same key of another account, or in another trip, is not cancelled.
            UUID member = user(s);
            settlement(s, trip, payer, other, member, key);
            UUID elsewhere = trip(s, owner);
            settlement(s, elsewhere, participant(s, elsewhere, owner), participant(s, elsewhere, user(s)), owner, key);
            // Nor for expenses, until it is cancelled for them.
            UUID first = expense(s, trip, payer, owner, 7);
            s.exec("UPDATE expenses SET client_key = ? WHERE id = ?", UUID.randomUUID(), first);
            try (var c = s.newConnection()) {
                c.setAutoCommit(false);
                ExpenseSchema.run(c, "INSERT INTO expenses (id, trip_id, currency, description, category, "
                        + "amount_minor, expense_date, payer_id, split_method, created_by, client_key, "
                        + "create_fingerprint) VALUES (gen_random_uuid(), ?, 'EUR', 'D', 'OTHER', 1, "
                        + "date '2027-05-02', ?, 'EQUAL', ?, ?, ?)", trip, payer, owner, key,
                        ExpenseSchema.FINGERPRINT);
                c.rollback(); // accepted by the insert trigger; it has no shares to commit with
            }
            cancel(s, trip, owner, "EXPENSE", key);
            assertThatThrownBy(() -> s.exec("INSERT INTO expenses (trip_id, currency, description, category, "
                    + "amount_minor, expense_date, payer_id, split_method, created_by, client_key, "
                    + "create_fingerprint) VALUES (?, 'EUR', 'D', 'OTHER', 1, date '2027-05-02', ?, 'EQUAL', ?, ?, ?)",
                    trip, payer, owner, key, ExpenseSchema.FINGERPRINT))
                    .isInstanceOf(SQLException.class).hasMessageContaining("creation_cancelled");
            // Existing records are still edited and deleted.
            s.exec("UPDATE expenses SET deleted_at = now(), deleted_by = created_by WHERE id = ?", first);

            assertThatThrownBy(() -> cancel(s, trip, owner, "OTHER", UUID.randomUUID()))
                    .hasMessageContaining("creation_cancellations_kind_check");
            assertThatThrownBy(() -> cancel(s, trip, owner, "EXPENSE", key))
                    .hasMessageContaining("creation_cancellations_pkey");

            s.exec("DELETE FROM trips WHERE id = ?", trip);
            assertThat(s.count("creation_cancellations")).isZero();
        }
    }
}
