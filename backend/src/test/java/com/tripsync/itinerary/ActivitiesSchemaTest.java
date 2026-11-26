package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** What the V9 activities table itself accepts and refuses, on a throwaway schema migrated to V9. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class ActivitiesSchemaTest {

    /** Columns that need an explicit cast because the values are given as text. */
    private static final Map<String, String> CASTS =
            Map.of("activity_date", "date", "start_time", "time", "end_time", "time");

    private static ScratchSchema schema;
    private static final UUID AUTHOR = UUID.randomUUID();
    private static final UUID TRIP = UUID.randomUUID();

    @BeforeAll
    static void migrate() throws Exception {
        schema = ScratchSchema.create("v9_scratch_");
        schema.flyway("9").migrate();
        user(AUTHOR);
        trip(TRIP, AUTHOR);
    }

    @AfterAll
    static void drop() throws Exception {
        if (schema != null) {
            schema.close();
        }
    }

    @BeforeEach
    void emptyTheTable() throws Exception {
        schema.exec("DELETE FROM activities");
    }

    private static void user(UUID id) throws Exception {
        schema.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
    }

    private static void trip(UUID id, UUID owner) throws Exception {
        Connection c = schema.connection();
        c.setAutoCommit(false);
        try {
            schema.exec("INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                    + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07')", id, owner);
            schema.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'OWNER')", id, owner);
            c.commit();
        } catch (Throwable e) {
            c.rollback();
            throw e;
        } finally {
            c.setAutoCommit(true);
        }
    }

    /** A minimal valid row (only what has no default), then {@code overrides} as column, value pairs. */
    private static UUID insert(Object... overrides) throws Exception {
        UUID id = UUID.randomUUID();
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", id);
        row.put("trip_id", TRIP);
        row.put("title", "Dinner");
        row.put("position", 0);
        row.put("created_by", AUTHOR);
        for (int i = 0; i < overrides.length; i += 2) {
            row.put((String) overrides[i], overrides[i + 1]);
        }
        List<String> marks = new ArrayList<>();
        List<Object> values = new ArrayList<>();
        row.forEach((column, value) -> {
            if (value == null) {
                marks.add("NULL");
            } else {
                marks.add(CASTS.containsKey(column) ? "CAST(? AS " + CASTS.get(column) + ")" : "?");
                values.add(value);
            }
        });
        schema.exec("INSERT INTO activities (" + String.join(", ", row.keySet()) + ") VALUES ("
                + String.join(", ", marks) + ")", values.toArray());
        return id;
    }

    private static Map<String, Object> stored(UUID id) throws Exception {
        return schema.query("SELECT *, start_time::text AS starts, end_time::text AS ends, activity_date::text AS day "
                + "FROM activities WHERE id = '" + id + "'").get(0);
    }

    private static void assertRefused(Throwable failure, String sqlState, String constraint) throws Exception {
        assertThat(failure).as("expected %s %s", sqlState, constraint).isInstanceOf(SQLException.class);
        assertThat(((SQLException) failure).getSQLState()).isEqualTo(sqlState);
        if (constraint != null) {
            assertThat(failure.getMessage()).contains(constraint);
        }
        assertThat(schema.count("activities")).isZero();
    }

    // ---- accepted

    @Test
    void defaultsFillEverythingThatWasNotSent() throws Exception {
        schema.exec("INSERT INTO activities (trip_id, title, position, created_by) VALUES (?, 'Idea', 0, ?)",
                TRIP, AUTHOR);
        Map<String, Object> row = schema.query("SELECT * FROM activities").get(0);

        assertThat(row.get("id")).isInstanceOf(UUID.class);
        assertThat(row.get("category")).isEqualTo("OTHER");
        assertThat(row.get("status")).isEqualTo("PLANNED");
        assertThat(row.get("version")).isEqualTo(0);
        assertThat(row.get("created_at")).isNotNull().isEqualTo(row.get("updated_at"));
        for (String column : List.of("description", "activity_date", "start_time", "end_time", "location_name",
                "address")) {
            assertThat(row.get(column)).as(column).isNull();
        }
    }

    @Test
    void aScheduledActivityStoresItsLocalDateAndTimesAsWritten() throws Exception {
        UUID id = insert("description", "Book ahead", "category", "FOOD_AND_DRINK", "activity_date", "2027-05-02",
                "start_time", "19:30", "end_time", "21:00", "location_name", "Trattoria", "address", "Via Roma 1",
                "version", 3, "position", 7);

        Map<String, Object> row = stored(id);
        assertThat(row.get("day")).isEqualTo("2027-05-02");
        assertThat(row.get("starts")).isEqualTo("19:30:00");
        assertThat(row.get("ends")).isEqualTo("21:00:00");
        assertThat(row.get("position")).isEqualTo(7);
        assertThat(row.get("version")).isEqualTo(3);
    }

    @Test
    void unscheduledUntimedAndStartOnlyActivitiesAreValid() throws Exception {
        insert("description", "Maybe", "location_name", "Somewhere", "address", "Street 1");
        insert("activity_date", "2027-05-02");
        insert("activity_date", "2027-05-02", "start_time", "09:00");
        assertThat(schema.count("activities")).isEqualTo(3);
    }

    @ParameterizedTest
    @CsvSource({"22:00,02:00", "23:59,00:00", "00:00,23:59", "12:00,11:59"})
    void anOvernightOrSameDayEndIsValid(String start, String end) throws Exception {
        UUID id = insert("activity_date", "2027-05-07", "start_time", start, "end_time", end);
        assertThat(stored(id).get("ends")).isEqualTo(end + ":00");
    }

    /** No trigger or cross-table rule: dates outside the trip, overlaps and shared positions are all stored. */
    @Test
    void datesOutsideTheTripOverlapsAndEqualPositionsAreNotTheDatabasesConcern() throws Exception {
        insert("activity_date", "2020-01-01");
        insert("activity_date", "2027-05-02", "start_time", "10:00", "end_time", "12:00", "position", 0);
        insert("activity_date", "2027-05-02", "start_time", "11:00", "end_time", "13:00", "position", 0);
        assertThat(schema.count("activities")).isEqualTo(3);
    }

    @ParameterizedTest
    @ValueSource(strings = {"TRANSPORT", "ACCOMMODATION", "FOOD_AND_DRINK", "SIGHTSEEING", "LEISURE", "SHOPPING",
        "NATURE", "NIGHTLIFE", "OTHER"})
    void everyApprovedCategoryIsAccepted(String category) throws Exception {
        assertThat(stored(insert("category", category)).get("category")).isEqualTo(category);
    }

    @ParameterizedTest
    @ValueSource(strings = {"PLANNED", "COMPLETED", "CANCELLED"})
    void everyApprovedStatusIsAccepted(String status) throws Exception {
        assertThat(stored(insert("status", status)).get("status")).isEqualTo(status);
    }

    /** Guards the escape list of the title check: letters that look like escapes are ordinary titles. */
    @ParameterizedTest
    @ValueSource(strings = {"v", "t", "n", "r", "f", "x", "0B", "x0B", " a ", "é"})
    void shortTitlesWithAnyVisibleCharacterAreAccepted(String title) throws Exception {
        insert("title", title);
    }

    @Test
    void textUpToTheColumnLengthIsAccepted() throws Exception {
        insert("title", "t".repeat(100), "description", "d".repeat(2000), "location_name", "l".repeat(100),
                "address", "a".repeat(300));
    }

    // ---- refused

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "     ", "\t", "\n", "\r", "\f", "\u000B", " \t\r\n\f\u000B "})
    void aBlankTitleIsRefused(String title) throws Exception {
        assertRefused(catchThrowable(() -> insert("title", title)), "23514", "activities_title_check");
    }

    @ParameterizedTest
    @CsvSource({"category,FOOD", "category,other", "category,''", "category,MUSEUM"})
    void anUnknownCategoryIsRefused(String column, String value) throws Exception {
        assertRefused(catchThrowable(() -> insert(column, value)), "23514", "activities_category_check");
    }

    @ParameterizedTest
    @ValueSource(strings = {"DONE", "planned", "", "DELETED", "SCHEDULED"})
    void anUnknownStatusIsRefused(String status) throws Exception {
        assertRefused(catchThrowable(() -> insert("status", status)), "23514", "activities_status_check");
    }

    @ParameterizedTest
    @ValueSource(strings = {"trip_id", "title", "category", "status", "position", "version", "created_by",
        "created_at", "updated_at"})
    void requiredColumnsCannotBeNull(String column) throws Exception {
        assertRefused(catchThrowable(() -> insert(column, null)), "23502", column);
    }

    @ParameterizedTest
    @CsvSource({"title,101", "description,2001", "location_name,101", "address,301"})
    void textBeyondTheColumnLengthIsRefused(String column, int length) throws Exception {
        assertRefused(catchThrowable(() -> insert(column, "x".repeat(length))), "22001", null);
    }

    @Test
    void timesNeedADateAndAnEndNeedsADifferentStart() throws Exception {
        assertRefused(catchThrowable(() -> insert("start_time", "10:00")), "23514",
                "activities_start_needs_date_check");
        assertRefused(catchThrowable(() -> insert("start_time", "10:00", "end_time", "11:00")), "23514",
                "activities_start_needs_date_check");
        assertRefused(catchThrowable(() -> insert("activity_date", "2027-05-02", "end_time", "11:00")), "23514",
                "activities_end_needs_start_check");
        assertRefused(catchThrowable(() -> insert("end_time", "11:00")), "23514", "activities_end_needs_start_check");
        for (String time : List.of("00:00", "10:00", "23:59")) {
            assertRefused(catchThrowable(() -> insert("activity_date", "2027-05-02", "start_time", time, "end_time",
                    time)), "23514", "activities_end_differs_check");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"10:00:01", "10:00:30", "10:00:59", "00:00:01", "24:00"})
    void aStartThatIsNotAWholeMinuteOfTheDayIsRefused(String time) throws Exception {
        assertRefused(catchThrowable(() -> insert("activity_date", "2027-05-02", "start_time", time)), "23514",
                "activities_start_time_check");
    }

    @ParameterizedTest
    @ValueSource(strings = {"11:00:01", "11:00:30", "23:59:59", "24:00"})
    void anEndThatIsNotAWholeMinuteOfTheDayIsRefused(String time) throws Exception {
        assertRefused(catchThrowable(() -> insert("activity_date", "2027-05-02", "start_time", "10:00", "end_time",
                time)), "23514", "activities_end_time_check");
    }

    /**
     * What TIME(0) does by itself, recorded so nobody relies on a rejection: a fraction of a second is rounded away
     * before the checks run. What is stored is still a whole minute, or it is refused.
     */
    @Test
    void fractionsOfASecondAreRoundedByTheColumnTypeBeforeTheChecks() throws Exception {
        UUID id = insert("activity_date", "2027-05-02", "start_time", "10:00:00.4", "end_time", "10:59:59.6");
        assertThat(stored(id).get("starts")).isEqualTo("10:00:00");
        assertThat(stored(id).get("ends")).isEqualTo("11:00:00");
        schema.exec("DELETE FROM activities");
        assertRefused(catchThrowable(() -> insert("activity_date", "2027-05-02", "start_time", "10:00:00.6")),
                "23514", "activities_start_time_check");
    }

    @Test
    void negativePositionAndVersionAreRefused() throws Exception {
        assertRefused(catchThrowable(() -> insert("position", -1)), "23514", "activities_position_check");
        assertRefused(catchThrowable(() -> insert("version", -1)), "23514", "activities_version_check");
    }

    @Test
    void theChecksApplyToUpdatesToo() throws Exception {
        UUID id = insert("activity_date", "2027-05-02", "start_time", "10:00", "end_time", "11:00");
        Map<String, Object> before = stored(id);
        Map<String, String> updates = Map.of(
                "activity_date = NULL", "activities_start_needs_date_check",
                "start_time = NULL", "activities_end_needs_start_check",
                "end_time = start_time", "activities_end_differs_check",
                "start_time = TIME '10:00:30'", "activities_start_time_check",
                "title = ' '", "activities_title_check",
                "position = -1", "activities_position_check");
        for (var update : updates.entrySet()) {
            Throwable failure = catchThrowable(() -> schema.exec("UPDATE activities SET " + update.getKey()));
            assertThat(failure).as(update.getKey()).isInstanceOf(SQLException.class)
                    .hasMessageContaining(update.getValue());
        }
        assertThat(stored(id)).isEqualTo(before);

        schema.exec("UPDATE activities SET activity_date = NULL, start_time = NULL, end_time = NULL");
        assertThat(stored(id).get("day")).isNull();
    }

    // ---- references

    @Test
    void theTripAndTheAuthorMustExist() throws Exception {
        assertRefused(catchThrowable(() -> insert("trip_id", UUID.randomUUID())), "23503", "activities_trip_fk");
        assertRefused(catchThrowable(() -> insert("created_by", UUID.randomUUID())), "23503",
                "activities_created_by_fk");
    }

    @Test
    void anAuthorWithActivitiesCannotBeDeletedAndNeedNotBeAMemberOfTheTrip() throws Exception {
        UUID author = UUID.randomUUID();
        user(author); // never a member of TRIP: authorship is not tied to membership
        UUID id = insert("created_by", author);

        Throwable failure = catchThrowable(() -> schema.exec("DELETE FROM users WHERE id = ?", author));

        assertThat(failure).isInstanceOf(SQLException.class).hasMessageContaining("activities_created_by_fk");
        assertThat(((SQLException) failure).getSQLState()).isEqualTo("23503");
        assertThat(stored(id).get("created_by")).isEqualTo(author);
        schema.exec("DELETE FROM activities");
        schema.exec("DELETE FROM users WHERE id = ?", author);
    }

    @Test
    void deletingATripDeletesItsActivitiesAndNoOthers() throws Exception {
        UUID doomed = UUID.randomUUID();
        trip(doomed, AUTHOR);
        insert("trip_id", doomed);
        insert("trip_id", doomed, "activity_date", "2027-05-02", "start_time", "10:00");
        UUID kept = insert();

        schema.exec("DELETE FROM trips WHERE id = ?", doomed);

        assertThat(schema.query("SELECT id FROM activities")).extracting(r -> r.get("id")).containsExactly(kept);
        assertThat(schema.count("users WHERE id = '" + AUTHOR + "'")).isEqualTo(1);
    }
}
