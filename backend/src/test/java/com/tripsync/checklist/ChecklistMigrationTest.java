package com.tripsync.checklist;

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

/** V15 (checklists) on throwaway schemas: the upgrade from V14 with data, what is refused and what cascades. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class ChecklistMigrationTest {

    private static ScratchSchema migrated() throws Exception {
        ScratchSchema s = ScratchSchema.create("v15_scratch_");
        s.flyway("15").migrate();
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

    private static UUID member(ScratchSchema s, UUID trip) throws Exception {
        UUID id = user(s);
        s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, id);
        return id;
    }

    private static UUID checklist(ScratchSchema s, UUID trip, UUID by) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO checklists (id, trip_id, title, position, created_by) VALUES (?, ?, 'L', 0, ?)", id, trip,
                by);
        return id;
    }

    private static UUID item(ScratchSchema s, UUID trip, UUID list, UUID by, UUID assignee) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO checklist_items (id, trip_id, checklist_id, title, position, created_by, assignee_id) "
                + "VALUES (?, ?, ?, 'I', 0, ?, CAST(? AS uuid))", id, trip, list, by,
                assignee == null ? null : assignee.toString());
        return id;
    }

    private static Map<String, Object> row(ScratchSchema s, UUID item) throws Exception {
        return s.query("SELECT * FROM checklist_items WHERE id = '" + item + "'").get(0);
    }

    @Test
    void v15UpgradesAV14DatabaseLeavingItsDataAlone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v15_scratch_")) {
            assertThat(s.flyway("14").migrate().migrationsExecuted).isEqualTo(14);
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            member(s, trip);
            List<String> reads = List.of("SELECT * FROM trips", "SELECT * FROM trip_members", "SELECT * FROM users");
            var before = new ArrayList<>();
            for (String read : reads) {
                before.add(s.query(read));
            }

            assertThat(s.flyway("15").migrate().migrationsExecuted).isEqualTo(1);
            s.flyway("15").validate();

            var after = new ArrayList<>();
            for (String read : reads) {
                after.add(s.query(read));
            }
            assertThat(after).isEqualTo(before);
            assertThat(s.count("checklists")).isZero();
            assertThat(s.count("checklist_items")).isZero();
            assertThat(s.query("SELECT indexname FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND tablename LIKE 'checklist%' ORDER BY indexname"))
                    .extracting(r -> r.get("indexname")).containsExactly("checklist_items_assignee_idx",
                            "checklist_items_order_idx", "checklist_items_pkey", "checklists_pkey",
                            "checklists_trip_id_key", "checklists_trip_position_idx");
        }
    }

    @Test
    void nothingOfOneTripCanBeNamedInAnother() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID here = trip(s, owner);
            UUID there = trip(s, owner);
            UUID stranger = member(s, there);
            UUID list = checklist(s, here, owner);
            UUID foreignList = checklist(s, there, owner);

            refused("checklist_items_checklist_fk", () -> item(s, here, foreignList, owner, null));
            refused("checklist_items_assignee_fk", () -> item(s, here, list, owner, stranger));
            refused("checklist_items_assignee_fk", () -> item(s, here, list, owner, user(s)));
            UUID mine = item(s, here, list, owner, owner);
            refused("checklist_items_checklist_fk",
                    () -> s.exec("UPDATE checklist_items SET trip_id = ?, assignee_id = NULL WHERE id = ?", there,
                            mine));
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "title = E' \\t '                        | checklist_items_title_check",
        "position = -1                           | checklist_items_position_check",
        "version = -1                            | checklist_items_version_check",
        "completed_at = now()                    | checklist_items_completed_check",
        "completed_by = created_by               | checklist_items_completed_check",
        "completed_at = now(), completed_by = gen_random_uuid() | checklist_items_completed_by_fk",
        "created_by = gen_random_uuid()          | checklist_items_created_by_fk"})
    void anItemRefusesUnacceptableValues(String assignment, String constraint) throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID id = item(s, trip, checklist(s, trip, owner), owner, null);

            refused(constraint,
                    () -> s.exec("UPDATE checklist_items SET " + assignment + " WHERE id = '" + id + "'"));
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "title = E' \\t '                  | checklists_title_check",
        "position = -1                     | checklists_position_check",
        "version = -1                      | checklists_version_check",
        "created_by = gen_random_uuid()    | checklists_created_by_fk"})
    void aChecklistRefusesUnacceptableValues(String assignment, String constraint) throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID id = checklist(s, trip(s, owner), owner);

            refused(constraint, () -> s.exec("UPDATE checklists SET " + assignment + " WHERE id = '" + id + "'"));
        }
    }

    /** What a departure does, whoever deletes the membership. */
    @Test
    void deletingAMembershipUnassignsAndMovesTheVersionAndNothingElse() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID leaver = member(s, trip);
            UUID stays = member(s, trip);
            UUID elsewhere = trip(s, owner);
            s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", elsewhere, leaver);
            UUID list = checklist(s, trip, leaver);
            UUID assigned = item(s, trip, list, leaver, leaver);
            s.exec("UPDATE checklist_items SET completed_at = now(), completed_by = ? WHERE id = ?", leaver, assigned);
            UUID other = item(s, trip, list, owner, stays);
            UUID foreign = item(s, elsewhere, checklist(s, elsewhere, owner), owner, leaver);
            Map<String, Object> before = row(s, assigned);
            Map<String, Object> untouched = row(s, other);
            Map<String, Object> abroad = row(s, foreign);

            s.exec("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, leaver);

            Map<String, Object> after = row(s, assigned);
            assertThat(after.get("assignee_id")).isNull();
            assertThat(after.get("version")).isEqualTo(1);
            assertThat(after.get("updated_at")).isNotEqualTo(before.get("updated_at"));
            for (String kept : List.of("trip_id", "checklist_id", "title", "position", "completed_at", "completed_by",
                    "created_by")) {
                assertThat(after.get(kept)).as(kept).isEqualTo(before.get(kept));
            }
            assertThat(row(s, other)).isEqualTo(untouched);
            assertThat(row(s, foreign)).isEqualTo(abroad);
            assertThat(s.count("checklists")).isEqualTo(2);
        }
    }

    @Test
    void anUnassignmentThatAlreadyMovesTheVersionIsNotCountedTwice() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID trip = trip(s, owner);
            UUID id = item(s, trip, checklist(s, trip, owner), owner, owner);

            s.exec("UPDATE checklist_items SET assignee_id = NULL, version = version + 1 WHERE id = ?", id);

            assertThat(row(s, id).get("version")).isEqualTo(1);
        }
    }

    @Test
    void aChecklistTakesItsItemsAndATripEverythingEvenWithAssignments() throws Exception {
        try (ScratchSchema s = migrated()) {
            UUID owner = user(s);
            UUID doomed = trip(s, owner);
            UUID assignee = member(s, doomed);
            UUID kept = trip(s, owner);
            UUID first = checklist(s, doomed, owner);
            UUID second = checklist(s, doomed, assignee);
            item(s, doomed, first, owner, assignee);
            item(s, doomed, second, assignee, owner);
            item(s, kept, checklist(s, kept, owner), owner, owner);

            s.exec("DELETE FROM checklists WHERE id = ?", first);
            assertThat(s.count("checklist_items")).isEqualTo(2);

            s.exec("DELETE FROM trips WHERE id = ?", doomed);

            assertThat(s.count("checklists")).isEqualTo(1);
            assertThat(s.count("checklist_items")).isEqualTo(1);
            assertThat(s.count("users")).isEqualTo(2);
        }
    }
}
