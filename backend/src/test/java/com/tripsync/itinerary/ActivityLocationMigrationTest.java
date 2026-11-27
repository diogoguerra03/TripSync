package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * V10 (activity location) on a throwaway schema (v10_scratch_ + 12 random hex digits): its upgrade from V9 with
 * data, a fresh migration, and its columns and constraints. Later migrations get their own tests; this one stays
 * pinned to "10".
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class ActivityLocationMigrationTest {

    private static final String COLUMNS = "latitude, longitude, location_source, place_id, place_attribution";

    private final UUID owner = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();

    private void seed(ScratchSchema s) throws Exception {
        s.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'O')", owner, owner + "@example.com");
        s.exec("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                + "end_date) VALUES (?, ?, 'T', 'Lisbon', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner);
    }

    private static List<Map<String, Object>> v9Rows(ScratchSchema s) throws Exception {
        return s.query("SELECT id, trip_id, title, description, category, activity_date, start_time, end_time, "
                + "location_name, address, status, position, version, created_by, created_at, updated_at "
                + "FROM activities ORDER BY title");
    }

    @Test
    void v10AddsEmptyColumnsAndLeavesExistingActivitiesAlone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v10_scratch_")) {
            assertThat(s.flyway("9").migrate().migrationsExecuted).isEqualTo(9);
            seed(s);
            s.exec("INSERT INTO activities (trip_id, title, position, created_by) VALUES (?, 'bare', 0, ?)",
                    trip, owner);
            s.exec("INSERT INTO activities (trip_id, title, location_name, address, activity_date, position, version, "
                    + "created_by) VALUES (?, 'text', 'Tower', 'Av. Brasilia', date '2027-05-02', 1, 4, ?)",
                    trip, owner);
            var before = v9Rows(s);

            var result = s.flyway("10").migrate();

            assertThat(result.success).isTrue();
            assertThat(result.migrationsExecuted).isEqualTo(1);
            s.flyway("10").validate();
            assertThat(v9Rows(s)).isEqualTo(before);
            assertThat(s.count("activities WHERE num_nulls(" + COLUMNS + ") = 5")).isEqualTo(2);
        }
    }

    @Test
    void aFreshDatabaseMigratesThroughV10WithNullableColumnsOfTheApprovedTypes() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v10_scratch_")) {
            assertThat(s.flyway("10").migrate().migrationsExecuted).isEqualTo(10);

            assertThat(s.query("SELECT column_name, data_type, is_nullable, character_maximum_length AS len, "
                    + "column_default AS def FROM information_schema.columns WHERE table_schema = '" + s.name()
                    + "' AND table_name = 'activities' AND ordinal_position > 16 ORDER BY ordinal_position"))
                    .extracting(r -> r.get("column_name") + " " + r.get("data_type")
                            + (r.get("len") != null ? "(" + r.get("len") + ")" : "")
                            + " " + r.get("is_nullable") + " " + r.get("def"))
                    .containsExactly("latitude double precision YES null", "longitude double precision YES null",
                            "location_source character varying(20) YES null",
                            "place_id character varying(512) YES null",
                            "place_attribution character varying(300) YES null");
            assertThat(s.query("SELECT indexname FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND tablename = 'activities' ORDER BY indexname"))
                    .extracting(r -> r.get("indexname"))
                    .containsExactly("activities_pkey", "activities_trip_date_position_idx");
        }
    }

    private void insert(ScratchSchema s, String values) throws Exception {
        s.exec("INSERT INTO activities (trip_id, title, position, created_by, " + COLUMNS + ") VALUES ('" + trip
                + "', 't', 0, '" + owner + "', " + values + ")");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        // half a pair, and every way of having metadata without a whole location
        "1, NULL, 'GEOAPIFY', NULL, NULL               | activities_place_complete_check",
        "NULL, 1, 'GEOAPIFY', NULL, NULL               | activities_place_complete_check",
        "1, NULL, NULL, NULL, NULL                     | activities_place_complete_check",
        "NULL, 1, NULL, NULL, NULL                     | activities_place_complete_check",
        "1, 1, NULL, NULL, NULL                        | activities_place_complete_check",
        "NULL, NULL, 'GEOAPIFY', NULL, NULL            | activities_place_complete_check",
        "NULL, NULL, NULL, 'id', NULL                  | activities_place_complete_check",
        "NULL, NULL, NULL, NULL, 'a'                   | activities_place_complete_check",
        "1, 1, NULL, 'id', 'a'                         | activities_place_complete_check",
        "1, 1, 'GOOGLE', NULL, NULL                    | activities_location_source_check",
        "1, 1, '', NULL, NULL                          | activities_location_source_check",
        "90.000001, 1, 'GEOAPIFY', NULL, NULL          | activities_latitude_check",
        "-90.000001, 1, 'GEOAPIFY', NULL, NULL         | activities_latitude_check",
        "1, 180.000001, 'GEOAPIFY', NULL, NULL         | activities_longitude_check",
        "1, -180.000001, 'GEOAPIFY', NULL, NULL        | activities_longitude_check",
        "'NaN', 1, 'GEOAPIFY', NULL, NULL              | activities_latitude_check",
        "'Infinity', 1, 'GEOAPIFY', NULL, NULL         | activities_latitude_check",
        "'-Infinity', 1, 'GEOAPIFY', NULL, NULL        | activities_latitude_check",
        "1, 'NaN', 'GEOAPIFY', NULL, NULL              | activities_longitude_check",
        "1, 'Infinity', 'GEOAPIFY', NULL, NULL         | activities_longitude_check",
        "1, '-Infinity', 'GEOAPIFY', NULL, NULL        | activities_longitude_check"})
    void theTableRefusesAnIncompleteOrInvalidLocation(String values, String constraint) throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v10_scratch_")) {
            s.flyway("10").migrate();
            seed(s);

            assertThatThrownBy(() -> insert(s, values))
                    .isInstanceOf(SQLException.class)
                    .hasMessageContaining(constraint);
            assertThat(s.count("activities")).isZero();
        }
    }

    @Test
    void theTableAcceptsNoLocationAWholeOneAndTheLimitsAndClearingAllOfIt() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v10_scratch_")) {
            s.flyway("10").migrate();
            seed(s);

            insert(s, "NULL, NULL, NULL, NULL, NULL");
            insert(s, "90, 180, 'GEOAPIFY', NULL, NULL");
            insert(s, "-90, -180, 'GEOAPIFY', '" + "i".repeat(512) + "', '" + "©".repeat(300) + "'");
            assertThat(s.count("activities")).isEqualTo(3);

            // Clearing only the coordinates would leave metadata behind.
            assertThatThrownBy(() -> s.exec("UPDATE activities SET latitude = NULL, longitude = NULL"))
                    .hasMessageContaining("activities_place_complete_check");
            s.exec("UPDATE activities SET latitude = NULL, longitude = NULL, location_source = NULL, "
                    + "place_id = NULL, place_attribution = NULL");
            assertThat(s.count("activities WHERE num_nulls(" + COLUMNS + ") = 5")).isEqualTo(3);
        }
    }
}
