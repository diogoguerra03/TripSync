package com.tripsync.trip;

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
 * V11 (trip cover) on a throwaway schema (v11_scratch_ + 12 random hex digits): its upgrade from V10 with data, a
 * fresh migration, and its columns and constraints. Pinned to "11".
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class TripCoverMigrationTest {

    private static final String COLUMNS = "cover_provider, cover_photo_id, cover_image_url, "
            + "cover_photographer_name, cover_photographer_url, cover_photo_url, cover_alt_text";

    private static final String[] COMPLETE = {"'UNSPLASH'", "'abc_-1'", "'https://images.unsplash.com/photo-1?ixid=a'",
        "'Ana'", "'https://unsplash.com/@ana'", "'https://unsplash.com/photos/abc'", "'a tram'"};

    private final UUID owner = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();

    private void seed(ScratchSchema s) throws Exception {
        s.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'O')", owner, owner + "@example.com");
        s.exec("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                + "end_date, description) VALUES (?, ?, 'T', 'Lisbon', 'PT', date '2027-05-01', date '2027-05-07', 'D') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner);
    }

    private static List<Map<String, Object>> v10Rows(ScratchSchema s) throws Exception {
        return s.query("SELECT id, owner_id, name, destination_city, destination_country, start_date, end_date, "
                + "description, created_at, updated_at FROM trips");
    }

    private void update(ScratchSchema s, String... values) throws Exception {
        s.exec("UPDATE trips SET (" + COLUMNS + ") = (" + String.join(", ", values) + ") WHERE id = '" + trip + "'");
    }

    private static String[] with(int index, String value) {
        String[] values = COMPLETE.clone();
        values[index] = value;
        return values;
    }

    @Test
    void v11AddsEmptyColumnsAndLeavesExistingTripsAlone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v11_scratch_")) {
            assertThat(s.flyway("10").migrate().migrationsExecuted).isEqualTo(10);
            seed(s);
            var before = v10Rows(s);

            var result = s.flyway("11").migrate();

            assertThat(result.success).isTrue();
            assertThat(result.migrationsExecuted).isEqualTo(1);
            s.flyway("11").validate();
            assertThat(v10Rows(s)).isEqualTo(before);
            assertThat(s.count("trips WHERE num_nulls(" + COLUMNS + ") = 7")).isEqualTo(1);
        }
    }

    @Test
    void aFreshDatabaseMigratesThroughV11WithNullableBoundedColumnsAndNoNewIndex() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v11_scratch_")) {
            assertThat(s.flyway("11").migrate().migrationsExecuted).isEqualTo(11);

            assertThat(s.query("SELECT column_name, data_type, is_nullable, character_maximum_length AS len, "
                    + "column_default AS def FROM information_schema.columns WHERE table_schema = '" + s.name()
                    + "' AND table_name = 'trips' AND column_name LIKE 'cover%' ORDER BY ordinal_position"))
                    .extracting(r -> r.get("column_name") + " " + r.get("data_type") + "(" + r.get("len") + ") "
                            + r.get("is_nullable") + " " + r.get("def"))
                    .containsExactly("cover_provider character varying(20) YES null",
                            "cover_photo_id character varying(64) YES null",
                            "cover_image_url character varying(1000) YES null",
                            "cover_photographer_name character varying(200) YES null",
                            "cover_photographer_url character varying(500) YES null",
                            "cover_photo_url character varying(500) YES null",
                            "cover_alt_text character varying(300) YES null");
            assertThat(s.query("SELECT indexname FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND tablename = 'trips' ORDER BY indexname"))
                    .extracting(r -> r.get("indexname"))
                    .containsExactly("trips_owner_start_idx", "trips_pkey");
        }
    }

    @Test
    void aWholeCoverIsAcceptedWithOrWithoutAlternativeTextAndCanBeRemoved() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v11_scratch_")) {
            s.flyway("11").migrate();
            seed(s);

            update(s, COMPLETE);
            update(s, with(6, "NULL"));
            update(s, "NULL", "NULL", "NULL", "NULL", "NULL", "NULL", "NULL");

            assertThat(s.count("trips WHERE num_nulls(" + COLUMNS + ") = 7")).isEqualTo(1);
        }
    }

    @Test
    void eachRequiredColumnMissingAndEachAloneIsRefused() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v11_scratch_")) {
            s.flyway("11").migrate();
            seed(s);
            for (int i = 0; i < 6; i++) {
                int index = i;
                assertThatThrownBy(() -> update(s, with(index, "NULL"))).as("without column " + i)
                        .isInstanceOf(SQLException.class).hasMessageContaining("trips_cover_complete_check");
            }
            for (int i = 0; i < 7; i++) {
                String[] alone = {"NULL", "NULL", "NULL", "NULL", "NULL", "NULL", "NULL"};
                alone[i] = COMPLETE[i];
                assertThatThrownBy(() -> update(s, alone)).as("only column " + i)
                        .isInstanceOf(SQLException.class).hasMessageContaining("trips_cover_complete_check");
            }
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "0 | 'PEXELS'                              | trips_cover_provider_check",
        "0 | ''                                    | trips_cover_provider_check",
        "1 | ''                                    | trips_cover_text_check",
        "1 | 'a/b'                                 | trips_cover_text_check",
        "3 | '   '                                 | trips_cover_text_check",
        "6 | ''                                    | trips_cover_text_check",
        "2 | 'http://images.unsplash.com/p'        | trips_cover_url_check",
        "2 | 'https://images.unsplash.com.evil/p'  | trips_cover_url_check",
        "4 | 'https://evil.test/@a'                | trips_cover_url_check",
        "5 | 'javascript:alert(1)'                 | trips_cover_url_check"})
    void theTableRefusesAnotherProviderAndUnacceptableValues(int column, String value, String constraint)
            throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v11_scratch_")) {
            s.flyway("11").migrate();
            seed(s);

            assertThatThrownBy(() -> update(s, with(column, value)))
                    .isInstanceOf(SQLException.class).hasMessageContaining(constraint);
        }
    }
}
