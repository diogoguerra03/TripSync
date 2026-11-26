package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;

/**
 * V9 (activities) on a throwaway schema (v9_scratch_ + 12 random hex digits): migrated to V8 with data in every
 * existing table, then V9 only. Later migrations get their own tests; this one stays pinned to "9".
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class ActivitiesMigrationTest {

    /** Every table that exists at V8, with a total order. */
    private static final Map<String, String> V8_TABLES = new LinkedHashMap<>();

    static {
        V8_TABLES.put("users", "id");
        V8_TABLES.put("trips", "id");
        V8_TABLES.put("trip_members", "trip_id, user_id");
        V8_TABLES.put("trip_invitations", "id");
        V8_TABLES.put("trip_invitation_sends", "trip_id, invitation_id, sent_at");
        V8_TABLES.put("trip_departures", "trip_id, user_id");
    }

    private final UUID owner = UUID.randomUUID();
    private final UUID member = UUID.randomUUID();
    private final UUID departed = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();
    private final UUID otherTrip = UUID.randomUUID();

    @Test
    void v9AddsAnEmptyActivitiesTableAndLeavesEveryExistingRowAlone() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v9_scratch_")) {
            assertThat(s.flyway("8").migrate().migrationsExecuted).isEqualTo(8);
            seedV8(s);
            Map<String, List<Map<String, Object>>> before = snapshot(s);
            before.forEach((table, rows) -> assertThat(rows).as(table + " has representative data").isNotEmpty());
            assertThat(tableExists(s)).isFalse();
            List<String> structureBefore = existingStructure(s);
            assertThat(structureBefore).isNotEmpty();

            var result = s.flyway("9").migrate();

            assertThat(result.success).isTrue();
            assertThat(result.migrationsExecuted).isEqualTo(1);
            assertThat(s.query("SELECT version, success FROM flyway_schema_history WHERE version IS NOT NULL "
                    + "ORDER BY installed_rank"))
                    .extracting(r -> r.get("version") + ":" + r.get("success"))
                    .containsExactly("1:true", "2:true", "3:true", "4:true", "5:true", "6:true", "7:true", "8:true",
                            "9:true");
            assertThat(s.flyway("9").migrate().migrationsExecuted).isZero();
            s.flyway("9").validate();

            assertThat(snapshot(s)).isEqualTo(before);
            assertThat(existingStructure(s)).isEqualTo(structureBefore);
            assertThat(s.count("activities")).isZero();

            // The new table works against rows that existed before it.
            s.exec("INSERT INTO activities (trip_id, title, position, created_by) VALUES (?, 'Old trip', 0, ?)",
                    trip, departed);
            s.exec("INSERT INTO activities (trip_id, title, position, created_by) VALUES (?, 'Other', 0, ?)",
                    otherTrip, owner);
            s.exec("DELETE FROM trips WHERE id = ?", trip);
            assertThat(s.query("SELECT title FROM activities")).extracting(r -> r.get("title")).containsExactly("Other");
        }
    }

    @Test
    void v9CreatesExactlyTheApprovedColumnsConstraintsAndIndex() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v9_scratch_")) {
            s.flyway("9").migrate();

            assertThat(s.query("SELECT column_name, data_type, is_nullable, character_maximum_length AS len, "
                    + "datetime_precision AS prec FROM information_schema.columns WHERE table_schema = '" + s.name()
                    + "' AND table_name = 'activities' ORDER BY ordinal_position"))
                    .extracting(r -> r.get("column_name") + " " + r.get("data_type")
                            + (r.get("len") != null ? "(" + r.get("len") + ")" : "")
                            + (String.valueOf(r.get("data_type")).startsWith("time") ? "(" + r.get("prec") + ")" : "")
                            + ("YES".equals(r.get("is_nullable")) ? "" : " not null"))
                    .containsExactly(
                            "id uuid not null",
                            "trip_id uuid not null",
                            "title character varying(100) not null",
                            "description character varying(2000)",
                            "category character varying(20) not null",
                            "activity_date date",
                            "start_time time without time zone(0)",
                            "end_time time without time zone(0)",
                            "location_name character varying(100)",
                            "address character varying(300)",
                            "status character varying(10) not null",
                            "position integer not null",
                            "version integer not null",
                            "created_by uuid not null",
                            "created_at timestamp with time zone(6) not null",
                            "updated_at timestamp with time zone(6) not null");

            Map<String, String> defaults = new LinkedHashMap<>();
            s.query("SELECT column_name, column_default FROM information_schema.columns WHERE table_schema = '"
                    + s.name() + "' AND table_name = 'activities' AND column_default IS NOT NULL")
                    .forEach(r -> defaults.put((String) r.get("column_name"), (String) r.get("column_default")));
            assertThat(defaults).containsOnlyKeys("id", "category", "status", "version", "created_at", "updated_at");
            assertThat(defaults.get("id")).isEqualTo("gen_random_uuid()");
            assertThat(defaults.get("category")).startsWith("'OTHER'");
            assertThat(defaults.get("status")).startsWith("'PLANNED'");
            assertThat(defaults.get("version")).isEqualTo("0");
            assertThat(defaults.get("created_at")).isEqualTo("now()");
            assertThat(defaults.get("updated_at")).isEqualTo("now()");

            // contype: p primary key, f foreign key, c check (NOT NULL entries of PostgreSQL 18 are left out)
            assertThat(s.query("SELECT conname FROM pg_constraint WHERE conrelid = '" + s.name()
                    + ".activities'::regclass AND contype IN ('p', 'f', 'c', 'u', 'x') ORDER BY conname"))
                    .extracting(r -> r.get("conname"))
                    .containsExactlyInAnyOrder("activities_pkey", "activities_trip_fk", "activities_created_by_fk",
                            "activities_title_check", "activities_category_check", "activities_status_check",
                            "activities_position_check", "activities_version_check",
                            "activities_start_needs_date_check", "activities_end_needs_start_check",
                            "activities_end_differs_check", "activities_start_time_check",
                            "activities_end_time_check");
            // confdeltype: c cascade, a no action
            assertThat(s.query("SELECT conname, confdeltype::text AS rule, confrelid::regclass::text AS target, "
                    + "condeferrable FROM pg_constraint WHERE conrelid = '" + s.name()
                    + ".activities'::regclass AND contype = 'f' ORDER BY conname"))
                    .extracting(r -> r.get("conname") + " " + r.get("rule") + " " + r.get("target") + " "
                            + r.get("condeferrable"))
                    .containsExactly("activities_created_by_fk a users false", "activities_trip_fk c trips false");
            assertThat((String) s.query("SELECT indexdef FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND indexname = 'activities_pkey'").get(0).get("indexdef"))
                    .contains("UNIQUE").endsWith("USING btree (id)");

            assertThat(s.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND tablename = 'activities' ORDER BY indexname"))
                    .extracting(r -> r.get("indexname"))
                    .containsExactly("activities_pkey", "activities_trip_date_position_idx");
            assertThat((String) s.query("SELECT indexdef FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND indexname = 'activities_trip_date_position_idx'").get(0).get("indexdef"))
                    .endsWith("USING btree (trip_id, activity_date, \"position\", id)")
                    .doesNotContain("UNIQUE", "WHERE");
            assertThat(s.count("pg_trigger WHERE tgrelid = '" + s.name() + ".activities'::regclass "
                    + "AND NOT tgisinternal")).isZero();
        }
    }

    /** Columns, constraints and indexes of every table that existed at V8. */
    private static List<String> existingStructure(ScratchSchema s) throws Exception {
        String tables = "('" + String.join("', '", V8_TABLES.keySet()) + "')";
        return s.query("SELECT table_name || ' column ' || column_name || ' ' || data_type || ' ' || is_nullable "
                + "|| ' ' || coalesce(column_default, '') AS line FROM information_schema.columns "
                + "WHERE table_schema = '" + s.name() + "' AND table_name IN " + tables
                + " UNION ALL SELECT c.relname || ' constraint ' || k.conname || ' ' || pg_get_constraintdef(k.oid) "
                + "FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid "
                + "JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = '" + s.name()
                + "' AND c.relname IN " + tables
                + " UNION ALL SELECT tablename || ' index ' || indexdef FROM pg_indexes WHERE schemaname = '"
                + s.name() + "' AND tablename IN " + tables + " ORDER BY line")
                .stream().map(r -> (String) r.get("line")).toList();
    }

    private static boolean tableExists(ScratchSchema s) throws Exception {
        return s.count("information_schema.tables WHERE table_schema = '" + s.name()
                + "' AND table_name = 'activities'") == 1;
    }

    private static Map<String, List<Map<String, Object>>> snapshot(ScratchSchema s) throws Exception {
        Map<String, List<Map<String, Object>>> rows = new LinkedHashMap<>();
        for (var table : V8_TABLES.entrySet()) {
            rows.put(table.getKey(), s.query("SELECT * FROM " + table.getKey() + " ORDER BY " + table.getValue()));
        }
        return rows;
    }

    /** Users, two trips with memberships, invitations of both kinds with their sends, and a departure. */
    private void seedV8(ScratchSchema s) throws Exception {
        s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'o@example.com', 'Owner')", owner);
        s.exec("INSERT INTO users (id, email, display_name, username) VALUES (?, 'm@example.com', 'Member', 'member1')",
                member);
        s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'd@example.com', 'Departed')", departed);
        Connection c = s.connection();
        c.setAutoCommit(false);
        try {
            for (UUID id : new UUID[] {trip, otherTrip}) {
                s.exec("INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                        + "end_date, description) VALUES (?, ?, 'T', 'C', 'PT', date '2027-01-01', date '2027-01-05', "
                        + "'Notes')", id, owner);
                s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'OWNER')", id, owner);
            }
            s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
            c.commit();
        } catch (Throwable e) {
            c.rollback();
            throw e;
        } finally {
            c.setAutoCommit(true);
        }
        UUID byEmail = UUID.randomUUID();
        UUID byUser = UUID.randomUUID();
        s.exec("INSERT INTO trip_invitations (id, trip_id, invitee_email, invited_by, expires_at) "
                + "VALUES (?, ?, 'x@example.com', ?, now() + interval '7 days')", byEmail, trip, owner);
        s.exec("INSERT INTO trip_invitations (id, trip_id, invitee_user_id, invited_by, expires_at) "
                + "VALUES (?, ?, ?, ?, now() + interval '7 days')", byUser, otherTrip, member, owner);
        s.exec("INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind) "
                + "SELECT trip_id, id, created_at, 'CREATE' FROM trip_invitations");
        s.exec("INSERT INTO trip_departures (trip_id, user_id, departed_at) VALUES (?, ?, now())", trip, departed);
    }
}
