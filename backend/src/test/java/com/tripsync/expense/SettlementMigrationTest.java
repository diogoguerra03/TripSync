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
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * V13 (settlements) on throwaway schemas (v13_scratch_ + 12 hex digits): the upgrade from V12 with data, and what
 * the table refuses. Pinned to "13".
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class SettlementMigrationTest {

    private static ScratchSchema migrated() throws Exception {
        ScratchSchema s = ScratchSchema.create("v13_scratch_");
        s.flyway("13").migrate();
        return s;
    }

    private static void refused(String constraint, ThrowingCallable statement) {
        assertThatThrownBy(statement).isInstanceOf(SQLException.class).hasMessageContaining(constraint);
    }

    /** A trip with its owner, one more person who has an identity but no membership. */
    private record World(UUID owner, UUID trip, UUID payer, UUID other) {
        static World in(ScratchSchema s) throws Exception {
            UUID owner = user(s);
            UUID trip = ExpenseSchema.trip(s, owner);
            return new World(owner, trip, participant(s, trip, owner), participant(s, trip, user(s)));
        }
    }

    private static UUID settlement(ScratchSchema s, UUID trip, UUID from, UUID to, UUID creator) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO settlements (id, trip_id, currency, from_participant_id, to_participant_id, "
                + "amount_minor, paid_on, created_by, client_key, create_fingerprint) "
                + "VALUES (?, ?, 'EUR', ?, ?, 5, date '2027-05-02', ?, ?, ?)", id, trip, from, to, creator,
                UUID.randomUUID(), ExpenseSchema.FINGERPRINT);
        return id;
    }

    @Test
    void v13UpgradesAV12DatabaseLeavingItsFinancialRecordsAlone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v13_scratch_")) {
            assertThat(s.flyway("12").migrate().migrationsExecuted).isEqualTo(12);
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID payer = participant(s, trip, owner);
            expense(s, trip, payer, owner, 100);
            s.exec("UPDATE trips SET budget_minor = 500 WHERE id = ?", trip);
            List<String> reads = List.of("SELECT * FROM trips", "SELECT * FROM trip_participants",
                    "SELECT * FROM expenses", "SELECT * FROM expense_shares");
            var before = new java.util.ArrayList<>();
            for (String read : reads) {
                before.add(s.query(read));
            }

            assertThat(s.flyway("13").migrate().migrationsExecuted).isEqualTo(1);
            s.flyway("13").validate();

            var after = new java.util.ArrayList<>();
            for (String read : reads) {
                after.add(s.query(read));
            }
            assertThat(after).isEqualTo(before);
            assertThat(s.count("settlements")).isZero();
        }
    }

    @Test
    void aFreshDatabaseMigratesThroughV13WithItsConstraintsAndIndexes() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v13_scratch_")) {
            assertThat(s.flyway("13").migrate().migrationsExecuted).isEqualTo(13);
            assertThat(s.query("SELECT indexname FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND tablename = 'settlements' ORDER BY indexname"))
                    .extracting(r -> r.get("indexname")).containsExactly("settlements_client_key_key",
                            "settlements_live_idx", "settlements_pkey", "settlements_trip_from_idx",
                            "settlements_trip_to_idx");
        }
    }

    @Test
    void nothingOfOneTripCanBeNamedByASettlementOfAnotherAndNobodyPaysThemselves() throws Exception {
        try (ScratchSchema s = migrated()) {
            World here = World.in(s);
            World there = World.in(s);

            refused("settlements_from_fk",
                    () -> settlement(s, here.trip(), there.payer(), here.other(), here.owner()));
            refused("settlements_to_fk",
                    () -> settlement(s, here.trip(), here.payer(), there.other(), here.owner()));
            refused("settlements_parties_check",
                    () -> settlement(s, here.trip(), here.payer(), here.payer(), here.owner()));

            UUID recorded = settlement(s, here.trip(), here.payer(), here.other(), here.owner());
            refused("settlements_from_fk", () -> s.exec("DELETE FROM trip_participants WHERE id = ?", here.payer()));
            refused("settlements_to_fk", () -> s.exec("DELETE FROM trip_participants WHERE id = ?", here.other()));
            assertThat(s.count("settlements WHERE id = '" + recorded + "'")).isEqualTo(1);
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "amount_minor = 0                  | settlements_amount_check",
        "amount_minor = -5                 | settlements_amount_check",
        "amount_minor = 100000000000       | settlements_amount_check",
        "paid_on = 'infinity'              | settlements_date_check",
        "note = E' \\n '                    | settlements_note_check",
        "create_fingerprint = 'ABC'        | settlements_fingerprint_check",
        "deleted_at = now()                | settlements_deleted_check",
        "deleted_by = created_by           | settlements_deleted_check",
        "deleted_at = now(), deleted_by = gen_random_uuid() | settlements_deleted_by_fk",
        "created_by = gen_random_uuid()    | settlements_created_by_fk"})
    void theRowRefusesUnacceptableValues(String assignment, String constraint) throws Exception {
        try (ScratchSchema s = migrated()) {
            World world = World.in(s);
            UUID id = settlement(s, world.trip(), world.payer(), world.other(), world.owner());

            refused(constraint, () -> s.exec("UPDATE settlements SET " + assignment + " WHERE id = '" + id + "'"));
        }
    }

    @Test
    void aSettlementIsInItsTripsCurrencyWhichThenCannotChangeEvenWhenItIsDeleted() throws Exception {
        try (ScratchSchema s = migrated()) {
            World world = World.in(s);
            s.exec("UPDATE trips SET currency = 'JPY' WHERE id = ?", world.trip());
            refused("settlements_trip_currency_fk",
                    () -> settlement(s, world.trip(), world.payer(), world.other(), world.owner()));
            s.exec("UPDATE trips SET currency = 'EUR' WHERE id = ?", world.trip());
            UUID id = settlement(s, world.trip(), world.payer(), world.other(), world.owner());

            refused("settlements_trip_currency_fk",
                    () -> s.exec("UPDATE trips SET currency = 'USD' WHERE id = ?", world.trip()));
            s.exec("UPDATE settlements SET deleted_at = now(), deleted_by = ? WHERE id = ?", world.owner(), id);
            refused("settlements_trip_currency_fk",
                    () -> s.exec("UPDATE trips SET currency = 'USD' WHERE id = ?", world.trip()));
        }
    }

    @Test
    void aClientKeyStaysTakenAfterDeletion() throws Exception {
        try (ScratchSchema s = migrated()) {
            World world = World.in(s);
            UUID first = settlement(s, world.trip(), world.payer(), world.other(), world.owner());
            UUID second = settlement(s, world.trip(), world.payer(), world.other(), world.owner());
            s.exec("UPDATE settlements SET deleted_at = now(), deleted_by = created_by WHERE id = ?", first);

            refused("settlements_client_key_key", () -> s.exec("UPDATE settlements SET client_key = (SELECT "
                    + "client_key FROM settlements WHERE id = '" + first + "') WHERE id = ?", second));
        }
    }

    @Test
    void deletingATripTakesItsExpensesSharesSettlementsAndParticipantsAndOnlyThose() throws Exception {
        try (ScratchSchema s = migrated()) {
            World doomed = World.in(s);
            World kept = World.in(s);
            expense(s, doomed.trip(), doomed.payer(), doomed.owner(), 7);
            settlement(s, doomed.trip(), doomed.other(), doomed.payer(), doomed.owner());
            UUID deleted = settlement(s, doomed.trip(), doomed.payer(), doomed.other(), doomed.owner());
            s.exec("UPDATE settlements SET deleted_at = now(), deleted_by = created_by WHERE id = ?", deleted);
            expense(s, kept.trip(), kept.payer(), kept.owner(), 3);
            settlement(s, kept.trip(), kept.other(), kept.payer(), kept.owner());

            s.exec("DELETE FROM trips WHERE id = ?", doomed.trip());

            assertThat(s.count("settlements")).isEqualTo(1);
            assertThat(s.count("expenses")).isEqualTo(1);
            assertThat(s.count("expense_shares")).isEqualTo(1);
            assertThat(s.count("trip_participants")).isEqualTo(2);
            assertThat(s.count("users")).isEqualTo(4);
        }
    }
}
