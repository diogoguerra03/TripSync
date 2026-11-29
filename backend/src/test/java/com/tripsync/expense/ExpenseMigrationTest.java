package com.tripsync.expense;

import static com.tripsync.expense.ExpenseSchema.expense;
import static com.tripsync.expense.ExpenseSchema.guest;
import static com.tripsync.expense.ExpenseSchema.participant;
import static com.tripsync.expense.ExpenseSchema.trip;
import static com.tripsync.expense.ExpenseSchema.user;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;

/**
 * V12 (trip currency and budget, participants, expenses) on throwaway schemas (v12_scratch_ + 12 hex digits): the
 * upgrade from V11 with data, and what the tables refuse. Pinned to "12". The allocation triggers are
 * ExpenseAllocationTest's.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class ExpenseMigrationTest {

    private static ScratchSchema migrated() throws Exception {
        ScratchSchema s = ScratchSchema.create("v12_scratch_");
        s.flyway("12").migrate();
        return s;
    }

    private static void refused(String constraint, ThrowingCallable statement) {
        assertThatThrownBy(statement).isInstanceOf(SQLException.class).hasMessageContaining(constraint);
    }

    /** A trip with an owner, their participant and one expense of 100. */
    private record World(UUID owner, UUID trip, UUID payer, UUID expense) {
        static World in(ScratchSchema s) throws Exception {
            UUID owner = user(s);
            UUID trip = ExpenseSchema.trip(s, owner);
            UUID payer = participant(s, trip, owner);
            return new World(owner, trip, payer, ExpenseSchema.expense(s, trip, payer, owner, 100));
        }
    }

    @Test
    void v12UpgradesAV11DatabaseLeavingItsRowsAloneAndGivingEveryTripEur() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v12_scratch_")) {
            assertThat(s.flyway("11").migrate().migrationsExecuted).isEqualTo(11);
            UUID owner = user(s);
            UUID member = user(s);
            UUID trip = trip(s, owner);
            trip(s, member);
            s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
            s.exec("INSERT INTO activities (trip_id, title, position, created_by) VALUES (?, 'a', 0, ?)", trip, member);
            s.exec("UPDATE trips SET cover_provider = 'UNSPLASH', cover_photo_id = 'p', cover_image_url = "
                    + "'https://images.unsplash.com/p', cover_photographer_name = 'N', cover_photographer_url = "
                    + "'https://unsplash.com/@n', cover_photo_url = 'https://unsplash.com/photos/p' WHERE id = ?", trip);
            String trips = "SELECT id, owner_id, name, destination_city, destination_country, start_date, end_date, "
                    + "description, created_at, updated_at, cover_photo_id, cover_image_url FROM trips ORDER BY id";
            String rest = "SELECT * FROM trip_members ORDER BY trip_id, user_id";
            var before = List.of(s.query(trips), s.query(rest), s.query("SELECT * FROM activities"));

            var result = s.flyway("12").migrate();

            assertThat(result.migrationsExecuted).isEqualTo(1);
            s.flyway("12").validate();
            assertThat(List.of(s.query(trips), s.query(rest), s.query("SELECT * FROM activities"))).isEqualTo(before);
            assertThat(s.count("trips WHERE currency = 'EUR' AND budget_minor IS NULL")).isEqualTo(2);
            assertThat(s.count("trip_participants")).isZero();
            assertThat(s.count("expenses")).isZero();
        }
    }

    @Test
    void aFreshDatabaseMigratesThroughV12AndHasNoSettlementsTable() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v12_scratch_")) {
            assertThat(s.flyway("12").migrate().migrationsExecuted).isEqualTo(12);
            assertThat(s.query("SELECT table_name FROM information_schema.tables WHERE table_schema = '" + s.name()
                    + "' AND table_name IN ('trip_participants', 'expenses', 'expense_shares', 'settlements') "
                    + "ORDER BY table_name")).extracting(r -> r.get("table_name"))
                    .containsExactly("expense_shares", "expenses", "trip_participants");
        }
    }

    @ParameterizedTest
    @EnumSource(TripCurrency.class)
    void everyCurrencyOfTheApplicationIsAcceptedByTheDatabase(TripCurrency currency) throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID trip = trip(s, user(s));
            s.exec("UPDATE trips SET currency = ? WHERE id = ?", currency.name(), trip);
        }
    }

    @Test
    void theCatalogueIsTheThirteenApprovedCurrenciesAndOnlyTheYenHasNoDecimals() throws Exception {
        assertThat(Arrays.stream(TripCurrency.values()).map(c -> c.name() + c.minorUnitDigits())).containsExactly(
                "EUR2", "USD2", "GBP2", "CHF2", "SEK2", "NOK2", "DKK2", "PLN2", "CZK2", "CAD2", "AUD2", "BRL2", "JPY0");
        assertThat(TripCurrency.of("eur")).isEmpty();
        assertThat(TripCurrency.of("JPY")).contains(TripCurrency.JPY);
        try (ScratchSchema s = migrated()) {
            UUID trip = trip(s, user(s));
            for (String code : new String[] {"HUF", "KWD", "eur", "XXX", ""}) {
                refused("trips_currency_check", () -> s.exec("UPDATE trips SET currency = ? WHERE id = ?", code, trip));
            }
        }
    }

    @Test
    void theBudgetIsAbsentOrAPositiveBoundedAmount() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID trip = trip(s, user(s));
            for (Long accepted : new Long[] {1L, ExpenseLimits.MAX_AMOUNT, null}) {
                s.exec("UPDATE trips SET budget_minor = ? WHERE id = ?", accepted, trip);
            }
            for (long wrong : new long[] {0, -1, ExpenseLimits.MAX_AMOUNT + 1}) {
                refused("trips_budget_check", () -> s.exec("UPDATE trips SET budget_minor = ? WHERE id = ?",
                        wrong, trip));
            }
        }
    }

    @Test
    void anAccountHasOneIdentityPerTripWhileGuestsMayShareAName() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID other = trip(s, owner);
            participant(s, trip, owner);
            participant(s, other, owner);
            guest(s, trip, "Sam");
            guest(s, trip, "Sam");

            refused("trip_participants_trip_user_key", () -> participant(s, trip, owner));
            refused("trip_participants_identity_check", () -> s.exec(
                    "INSERT INTO trip_participants (trip_id, user_id, guest_name) VALUES (?, ?, 'Sam')", other,
                    user(s)));
            refused("trip_participants_identity_check",
                    () -> s.exec("INSERT INTO trip_participants (trip_id) VALUES (?)", trip));
            refused("trip_participants_guest_name_check", () -> guest(s, trip, " \t "));
            assertThatThrownBy(() -> guest(s, trip, "x".repeat(101))).isInstanceOf(SQLException.class);
            // No membership is needed, and none is made.
            assertThat(s.count("trip_members")).isEqualTo(2);
        }
    }

    @Test
    void nothingOfOneTripCanReferenceAnother() throws Exception {
        try (ScratchSchema s = migrated()) {
            World here = World.in(s);
            World there = World.in(s);

            refused("expenses_payer_fk", () -> expense(s, here.trip(), there.payer(), here.owner(), 5));
            refused("expense_shares_participant_fk", () -> s.exec("UPDATE expense_shares SET participant_id = ? "
                    + "WHERE expense_id = ?", there.payer(), here.expense()));
            refused("expense_shares_expense_fk", () -> s.exec("INSERT INTO expense_shares VALUES (?, ?, ?, 1)",
                    here.expense(), there.trip(), there.payer()));
            refused("expense_shares_expense_fk", () -> s.exec("INSERT INTO expense_shares VALUES (?, ?, ?, 1)",
                    there.expense(), here.trip(), here.payer()));
            // A referenced identity cannot move to another trip or take another id.
            assertThatThrownBy(() -> s.exec("UPDATE trip_participants SET id = ? WHERE id = ?", UUID.randomUUID(),
                    here.payer())).isInstanceOf(SQLException.class);
            // One who only paid and one who only owes: neither reference lets them go, nor takes records along.
            UUID paysOnly = guest(s, here.trip(), "P");
            UUID owesOnly = guest(s, here.trip(), "O");
            s.connection().setAutoCommit(false);
            UUID split = UUID.randomUUID();
            ExpenseSchema.insertExpense(s.connection(), split, here.trip(), paysOnly, here.owner(), 3);
            ExpenseSchema.insertShare(s.connection(), split, here.trip(), owesOnly, 3);
            s.connection().commit();
            s.connection().setAutoCommit(true);
            refused("expenses_payer_fk", () -> s.exec("DELETE FROM trip_participants WHERE id = ?", paysOnly));
            refused("expense_shares_participant_fk",
                    () -> s.exec("DELETE FROM trip_participants WHERE id = ?", owesOnly));
            assertThat(s.count("expenses WHERE id = '" + split + "'")).isEqualTo(1);
        }
    }

    @Test
    void anExpenseIsInItsTripsCurrencyWhichThenCannotChangeEvenWhenTheExpenseIsDeleted() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            // Participants alone do not lock it.
            UUID payer = participant(s, trip, owner);
            s.exec("UPDATE trips SET currency = 'JPY' WHERE id = ?", trip);
            refused("expenses_trip_currency_fk", () -> expense(s, trip, payer, owner, 5));
            s.exec("UPDATE trips SET currency = 'EUR' WHERE id = ?", trip);
            UUID expense = expense(s, trip, payer, owner, 5);

            refused("expenses_trip_currency_fk",
                    () -> s.exec("UPDATE trips SET currency = 'USD' WHERE id = ?", trip));
            refused("expenses_trip_currency_fk",
                    () -> s.exec("UPDATE expenses SET currency = 'USD' WHERE id = ?", expense));
            s.exec("UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE id = ?", owner, expense);
            refused("expenses_trip_currency_fk",
                    () -> s.exec("UPDATE trips SET currency = 'USD' WHERE id = ?", trip));
            // The rest of the trip is as free to change as before.
            s.exec("UPDATE trips SET name = 'New', budget_minor = 5, currency = 'EUR' WHERE id = ?", trip);
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "amount_minor = 0                  | expenses_amount_check",
        "amount_minor = -100               | expenses_amount_check",
        "amount_minor = 100000000000       | expenses_amount_check",
        "description = ' '                 | expenses_description_check",
        "notes = E' \\n '                  | expenses_notes_check",
        "category = 'SIGHTSEEING'          | expenses_category_check",
        "split_method = 'PERCENTAGE'       | expenses_split_method_check",
        "expense_date = 'infinity'         | expenses_date_check",
        "create_fingerprint = 'ABC'        | expenses_fingerprint_check",
        "version = -1                      | expenses_version_check",
        "deleted_at = now()                | expenses_deleted_check",
        "deleted_by = created_by           | expenses_deleted_check",
        "deleted_at = now(), deleted_by = gen_random_uuid() | expenses_deleted_by_fk",
        "created_by = gen_random_uuid()    | expenses_created_by_fk"})
    void theExpenseRowRefusesUnacceptableValues(String assignment, String constraint) throws Exception {
        try (ScratchSchema s = migrated()) {
            World world = World.in(s);

            refused(constraint, () -> s.exec("UPDATE expenses SET " + assignment + " WHERE id = '"
                    + world.expense() + "'"));
        }
    }

    @Test
    void aShareIsPositiveAndBoundedAndAParticipantHasOnePerExpense() throws Exception {
        try (ScratchSchema s = migrated()) {
            World world = World.in(s);
            for (long wrong : new long[] {0, -1, ExpenseLimits.MAX_AMOUNT + 1}) {
                refused("expense_shares_amount_check", () -> s.exec(
                        "UPDATE expense_shares SET share_minor = ? WHERE expense_id = ?", wrong, world.expense()));
            }
            refused("expense_shares_pkey", () -> s.exec("INSERT INTO expense_shares VALUES (?, ?, ?, 1)",
                    world.expense(), world.trip(), world.payer()));
        }
    }

    @Test
    void aClientKeyIsUniquePerTripAndCreatorAlsoAfterDeletion() throws Exception {
        try (ScratchSchema s = migrated()) {
            World world = World.in(s);
            UUID second = expense(s, world.trip(), world.payer(), world.owner(), 5);
            String sameKey = "UPDATE expenses SET client_key = (SELECT client_key FROM expenses WHERE id = '"
                    + world.expense() + "') WHERE id = ?";
            s.exec("UPDATE expenses SET deleted_at = now(), deleted_by = created_by WHERE id = ?", world.expense());

            refused("expenses_client_key_key", () -> s.exec(sameKey, second));
            // The same creator may use the same value in another trip.
            UUID elsewhere = ExpenseSchema.trip(s, world.owner());
            UUID there = participant(s, elsewhere, world.owner());
            UUID third = expense(s, elsewhere, there, world.owner(), 5);
            s.exec(sameKey, third);
            // And so may another creator in the same trip.
            s.exec("UPDATE expenses SET created_by = ? WHERE id = ?", user(s), second);
            s.exec(sameKey, second);
        }
    }

    @Test
    void membershipChangesLeaveTheRecordsAndDeletingATripTakesOnlyItsOwn() throws Exception {
        try (ScratchSchema s = migrated()) {
            World doomed = World.in(s);
            World kept = World.in(s);
            UUID member = user(s);
            s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", doomed.trip(), member);
            UUID theirs = participant(s, doomed.trip(), member);
            UUID deleted = expense(s, doomed.trip(), theirs, member, 7);
            s.exec("UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE id = ?", doomed.owner(), deleted);
            guest(s, doomed.trip(), "Sam");

            s.exec("DELETE FROM trip_members WHERE user_id = ?", member);
            assertThat(s.count("trip_participants WHERE id = '" + theirs + "'")).isEqualTo(1);
            assertThat(s.count("expenses")).isEqualTo(3);

            s.exec("DELETE FROM trips WHERE id = ?", doomed.trip());

            assertThat(s.count("expenses")).isEqualTo(1);
            assertThat(s.count("expense_shares WHERE expense_id = '" + kept.expense() + "'")).isEqualTo(1);
            assertThat(s.count("expense_shares")).isEqualTo(1);
            assertThat(s.count("trip_participants")).isEqualTo(1);
            assertThat(s.count("users")).isEqualTo(3);
        }
    }
}
