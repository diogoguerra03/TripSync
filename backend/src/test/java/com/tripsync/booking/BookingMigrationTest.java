package com.tripsync.booking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** V16 (bookings) on throwaway schemas: the upgrade from V15 with data, what is refused, links and cascades. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class BookingMigrationTest {

    private static ScratchSchema migrated() throws Exception {
        ScratchSchema s = ScratchSchema.create("v16_scratch_");
        s.flyway("16").migrate();
        return s;
    }

    private static void refused(String constraint, ThrowingCallable statement) {
        assertThatThrownBy(statement).isInstanceOf(SQLException.class).hasMessageContaining(constraint);
    }

    private static UUID user(ScratchSchema s) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        return id;
    }

    private static UUID trip(ScratchSchema s, UUID owner) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, owner);
        return id;
    }

    private static UUID activity(ScratchSchema s, UUID trip, UUID by) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO activities (id, trip_id, title, position, created_by) VALUES (?, ?, 'A', 0, ?)", id, trip, by);
        return id;
    }

    /** A live expense with its one share, in one statement (the allocation check is deferred to commit). */
    private static UUID expense(ScratchSchema s, UUID trip, UUID by) throws Exception {
        UUID participant = UUID.randomUUID();
        s.exec("INSERT INTO trip_participants (id, trip_id, user_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
                participant, trip, by);
        UUID payer = (UUID) s.query("SELECT id FROM trip_participants WHERE trip_id = '" + trip + "' AND user_id = '"
                + by + "'").get(0).get("id");
        UUID id = UUID.randomUUID();
        s.exec("WITH e AS (INSERT INTO expenses (id, trip_id, currency, description, category, amount_minor, "
                + "expense_date, payer_id, split_method, created_by, client_key, create_fingerprint) "
                + "VALUES (?, ?, 'EUR', 'D', 'OTHER', 1, date '2027-05-02', ?, 'EQUAL', ?, gen_random_uuid(), "
                + "repeat('0', 64)) RETURNING id) INSERT INTO expense_shares SELECT id, ?, ?, 1 FROM e",
                id, trip, payer, by, trip, payer);
        return id;
    }

    private static UUID booking(ScratchSchema s, UUID trip, UUID by, UUID activity, UUID expense) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO bookings (id, trip_id, category, title, created_by, activity_id, expense_id) "
                + "VALUES (?, ?, 'FLIGHT', 'B', ?, CAST(? AS uuid), CAST(? AS uuid))", id, trip, by,
                activity == null ? null : activity.toString(), expense == null ? null : expense.toString());
        return id;
    }

    private static Map<String, Object> row(ScratchSchema s, UUID booking) throws Exception {
        return s.query("SELECT * FROM bookings WHERE id = '" + booking + "'").get(0);
    }

    @Test
    void v16UpgradesAV15DatabaseLeavingItsDataAlone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v16_scratch_")) {
            assertThat(s.flyway("15").migrate().migrationsExecuted).isEqualTo(15);
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            activity(s, trip, owner);
            expense(s, trip, owner);
            List<String> reads = List.of("SELECT * FROM trips", "SELECT * FROM trip_members", "SELECT * FROM users",
                    "SELECT * FROM activities", "SELECT * FROM expenses", "SELECT * FROM expense_shares");
            var before = new ArrayList<>();
            for (String read : reads) {
                before.add(s.query(read));
            }

            assertThat(s.flyway("16").migrate().migrationsExecuted).isEqualTo(1);
            s.flyway("16").validate();

            var after = new ArrayList<>();
            for (String read : reads) {
                after.add(s.query(read));
            }
            assertThat(after).isEqualTo(before);
            assertThat(s.count("bookings")).isZero();
            assertThat(s.query("SELECT indexname FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND tablename = 'bookings' ORDER BY indexname"))
                    .extracting(r -> r.get("indexname")).containsExactly("bookings_activity_idx",
                            "bookings_expense_idx", "bookings_pkey", "bookings_trip_start_idx");
        }
    }

    @Test
    void aBookingCanOnlyLinkToWhatIsInItsOwnTrip() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID here = trip(s, owner);
            UUID there = trip(s, owner);
            UUID foreignActivity = activity(s, there, owner);
            UUID foreignExpense = expense(s, there, owner);

            refused("bookings_activity_fk", () -> booking(s, here, owner, foreignActivity, null));
            refused("bookings_expense_fk", () -> booking(s, here, owner, null, foreignExpense));
            refused("bookings_activity_fk", () -> booking(s, here, owner, UUID.randomUUID(), null));
            refused("bookings_expense_fk", () -> booking(s, here, owner, null, UUID.randomUUID()));
            UUID mine = booking(s, here, owner, activity(s, here, owner), expense(s, here, owner));
            refused("bookings_", () -> s.exec("UPDATE bookings SET trip_id = ? WHERE id = ?", there, mine));
            refused("bookings_activity_fk",
                    () -> s.exec("UPDATE bookings SET activity_id = ? WHERE id = ?", foreignActivity, mine));
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "title = E' \\t '                         | bookings_title_check",
        "provider = ' '                           | bookings_provider_check",
        "confirmation_ref = E'\\t'                | bookings_confirmation_ref_check",
        "notes = E'\\n'                           | bookings_notes_check",
        "origin = E'\\t'                          | bookings_origin_check",
        "destination = ' '                        | bookings_destination_check",
        "location_name = ' '                      | bookings_location_name_check",
        "address = E'\\n'                         | bookings_address_check",
        "category = 'TAXI'                        | bookings_category_check",
        "status = 'DONE'                          | bookings_status_check",
        "version = -1                             | bookings_version_check",
        "created_by = gen_random_uuid()           | bookings_created_by_fk",
        "start_time = time '10:00'                | bookings_start_time_needs_date_check",
        "start_tz = 'Europe/Lisbon'               | bookings_start_tz_needs_time_check",
        "start_date = date '2027-05-01', end_time = time '10:00' | bookings_end_time_needs_date_check",
        "start_date = date '2027-05-01', end_tz = 'Europe/Lisbon' | bookings_end_tz_needs_time_check",
        "end_date = date '2027-05-02'             | bookings_end_needs_start_check",
        "start_date = date '1899-12-31'           | bookings_date_check",
        "start_date = date '2201-01-01'           | bookings_date_check",
        "start_date = 'infinity'                  | bookings_date_check",
        "start_date = date '2027-05-01', start_time = time '10:00:30' | bookings_time_check",
        "start_date = date '2027-05-01', start_time = time '24:00'    | bookings_time_check",
        "start_tz = ''                            | bookings_",
        "category = 'RESTAURANT', origin = 'A'    | bookings_route_category_check",
        "category = 'OTHER', destination = 'A'    | bookings_route_category_check",
        "url = 'http://example.com'               | bookings_url_check",
        "url = 'javascript:x'                     | bookings_url_check",
        "url = 'https://a b'                      | bookings_url_check"})
    void aBookingRefusesUnacceptableValues(String assignment, String constraint) throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID id = booking(s, trip, owner, null, null);

            refused(constraint, () -> s.exec("UPDATE bookings SET " + assignment + " WHERE id = '" + id + "'"));
        }
    }

    @Test
    void routeFieldsAndDefaultsAreAcceptedWhereTheyBelong() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID id = booking(s, trip, owner, null, null);

            s.exec("UPDATE bookings SET origin = 'A', destination = 'B', start_date = date '2027-05-01', "
                    + "start_time = time '10:00', start_tz = 'Europe/Lisbon', url = 'https://example.com/x' WHERE id = ?",
                    id);

            assertThat(row(s, id).get("status")).isEqualTo("PLANNED");
            assertThat(row(s, id).get("version")).isEqualTo(0);
            assertThat(row(s, id).get("origin")).isEqualTo("A");
        }
    }

    @Test
    void deletingAnActivityUnlinksAndMovesTheVersionAndNothingElse() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID elsewhere = trip(s, owner);
            UUID doomed = activity(s, trip, owner);
            UUID stays = activity(s, trip, owner);
            UUID linked = booking(s, trip, owner, doomed, null);
            UUID other = booking(s, trip, owner, stays, null);
            UUID foreign = booking(s, elsewhere, owner, activity(s, elsewhere, owner), null);
            Map<String, Object> before = row(s, linked);
            Map<String, Object> untouched = row(s, other);
            Map<String, Object> abroad = row(s, foreign);

            s.exec("DELETE FROM activities WHERE id = ?", doomed);

            Map<String, Object> after = row(s, linked);
            assertThat(after.get("activity_id")).isNull();
            assertThat(after.get("version")).isEqualTo(1);
            assertThat(after.get("updated_at")).isNotEqualTo(before.get("updated_at"));
            for (String kept : List.of("trip_id", "title", "category", "status", "created_by", "created_at")) {
                assertThat(after.get(kept)).as(kept).isEqualTo(before.get(kept));
            }
            assertThat(row(s, other)).isEqualTo(untouched);
            assertThat(row(s, foreign)).isEqualTo(abroad);
        }
    }

    @Test
    void onlyTheEndOfALinkMovesTheVersion() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID first = activity(s, trip, owner);
            UUID second = activity(s, trip, owner);
            UUID id = booking(s, trip, owner, null, null);

            s.exec("UPDATE bookings SET activity_id = ? WHERE id = ?", first, id);
            assertThat(row(s, id).get("version")).as("linking").isEqualTo(0);
            s.exec("UPDATE bookings SET activity_id = ? WHERE id = ?", second, id);
            assertThat(row(s, id).get("version")).as("from one activity to another").isEqualTo(0);
            Object updatedAt = row(s, id).get("updated_at");
            s.exec("UPDATE bookings SET title = 'Other', notes = 'n', url = 'https://example.com/x' WHERE id = ?", id);
            Map<String, Object> after = row(s, id);
            assertThat(after.get("version")).as("an unrelated column").isEqualTo(0);
            assertThat(after.get("updated_at")).isEqualTo(updatedAt);
            assertThat(after.get("activity_id")).isEqualTo(second);
        }
    }

    @Test
    void anUnlinkingThatAlreadyMovesTheVersionIsNotCountedTwice() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID id = booking(s, trip, owner, activity(s, trip, owner), null);

            s.exec("UPDATE bookings SET activity_id = NULL, version = version + 1 WHERE id = ?", id);

            assertThat(row(s, id).get("version")).isEqualTo(1);
        }
    }

    @Test
    void severalBookingsMayShareAnExpenseAndASoftDeletedExpenseKeepsItsLinks() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID expense = expense(s, trip, owner);
            UUID first = booking(s, trip, owner, null, expense);
            UUID second = booking(s, trip, owner, null, expense);

            s.exec("UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE id = ?", owner, expense);

            assertThat(row(s, first).get("expense_id")).isEqualTo(expense);
            assertThat(row(s, second).get("expense_id")).isEqualTo(expense);
            assertThat(row(s, first).get("version")).isEqualTo(0);
            assertThat(s.count("bookings")).isEqualTo(2);
        }
    }

    @Test
    void anExpenseThatIsStillLinkedCannotBeHardDeleted() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID expense = expense(s, trip, owner);
            UUID id = booking(s, trip, owner, null, expense);

            refused("bookings_expense_fk", () -> s.exec("DELETE FROM expenses WHERE id = ?", expense));

            s.exec("DELETE FROM bookings WHERE id = ?", id);
            s.exec("DELETE FROM expenses WHERE id = ?", expense);
            assertThat(s.count("expenses")).isZero();
        }
    }

    @Test
    void deletingATripTakesItsBookingsEvenWithLinksAndLeavesOtherTripsAlone() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID doomed = trip(s, owner);
            UUID kept = trip(s, owner);
            UUID expense = expense(s, doomed, owner);
            booking(s, doomed, owner, activity(s, doomed, owner), expense);
            booking(s, doomed, owner, null, expense);
            booking(s, doomed, owner, null, null);
            booking(s, kept, owner, activity(s, kept, owner), expense(s, kept, owner));

            s.exec("DELETE FROM trips WHERE id = ?", doomed);

            assertThat(s.count("bookings")).isEqualTo(1);
            assertThat(s.count("activities")).isEqualTo(1);
            assertThat(s.count("expenses")).isEqualTo(1);
            assertThat(s.count("users")).isEqualTo(1);
        }
    }

    @Test
    void aBookingStaysWhenItsCreatorLeavesTheTrip() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID guest = user(s);
            s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, guest);
            UUID id = booking(s, trip, guest, null, null);

            s.exec("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, guest);

            assertThat(row(s, id).get("created_by")).isEqualTo(guest);
        }
    }
}
