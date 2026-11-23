package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;

/**
 * V4 applied on top of V3 data: a throwaway schema (v4_scratch_ + 12 random hex digits, created and dropped
 * by this test inside the guarded test database, see {@link TestDatabase}) is migrated to V3 with Flyway,
 * seeded with trips and members, then migrated to V4. Every CHECK is shown to reject a row that violates
 * exactly that rule, the partial unique index and the foreign keys are exercised, and the V3 data is shown
 * to be untouched. No Spring context.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class InvitationsMigrationTest {

    private static final String PREFIX = "v4_scratch_";

    private static Connection connect() throws Exception {
        TestDatabase.Settings s = TestDatabase.settings();
        Properties props = new Properties();
        props.setProperty("user", s.username());
        props.setProperty("password", s.password());
        props.setProperty("connectTimeout", "10");
        props.setProperty("loginTimeout", "10");
        Connection c = DriverManager.getConnection(s.url(), props);
        try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery("SELECT current_database()")) {
            rs.next();
            assertThat(rs.getString(1)).isEqualTo(s.databaseName());
        } catch (Throwable e) {
            c.close();
            throw e;
        }
        return c;
    }

    private static Flyway flyway(String schema, String target) {
        TestDatabase.Settings s = TestDatabase.settings();
        var config = Flyway.configure()
                .dataSource(s.url(), s.username(), s.password())
                .schemas(schema)
                .defaultSchema(schema)
                .locations("classpath:db/migration")
                .cleanDisabled(true);
        if (target != null) {
            config.target(target);
        }
        return config.load();
    }

    private static void exec(Connection c, String sql, Object... args) throws Exception {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                ps.setObject(i + 1, args[i]);
            }
            ps.execute();
        }
    }

    private static List<Map<String, Object>> query(Connection c, String sql) throws Exception {
        List<Map<String, Object>> rows = new ArrayList<>();
        try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
            var meta = rs.getMetaData();
            while (rs.next()) {
                Map<String, Object> row = new LinkedHashMap<>();
                for (int i = 1; i <= meta.getColumnCount(); i++) {
                    row.put(meta.getColumnName(i), rs.getObject(i));
                }
                rows.add(row);
            }
        }
        return rows;
    }

    private static long count(Connection c, String table) throws Exception {
        return (Long) query(c, "SELECT count(*) AS n FROM " + table).get(0).get("n");
    }

    /** Column overrides of one invitation row; the defaults describe a valid PENDING invitation. */
    private static final class Row {
        final Map<String, Object> v = new LinkedHashMap<>();

        Row(UUID trip, UUID invitedBy) {
            v.put("trip_id", trip);
            v.put("invitee_email", "alice@example.com");
            v.put("invited_by", invitedBy);
            v.put("status", "PENDING");
            v.put("created_at", "2030-01-01 00:00:00+00");
            v.put("last_sent_at", "2030-01-01 00:00:00+00");
            v.put("expires_at", "2030-01-08 00:00:00+00");
            v.put("responded_at", null);
            v.put("accepted_by", null);
        }

        Row with(String column, Object value) {
            v.put(column, value);
            return this;
        }

        Row terminal(String status, String respondedAt) {
            v.put("status", status);
            v.put("responded_at", respondedAt);
            return this;
        }
    }

    private static void insert(Connection c, Row row) throws Exception {
        List<String> placeholders = new ArrayList<>();
        List<Object> args = new ArrayList<>();
        for (var e : row.v.entrySet()) {
            String column = e.getKey();
            boolean timestamp = column.endsWith("_at");
            boolean uuid = column.equals("trip_id") || column.equals("invited_by") || column.equals("accepted_by");
            placeholders.add(timestamp ? "CAST(? AS timestamptz)" : uuid ? "CAST(? AS uuid)" : "?");
            Object value = e.getValue();
            args.add(value instanceof UUID u ? u.toString() : value);
        }
        exec(c, "INSERT INTO trip_invitations (" + String.join(", ", row.v.keySet()) + ") VALUES ("
                + String.join(", ", placeholders) + ")", args.toArray());
    }

    private static void assertRejectedBy(Connection c, Row row, String constraint) {
        Throwable failure = catchThrowable(() -> insert(c, row));
        assertThat(failure).as(constraint).isInstanceOf(SQLException.class);
        assertThat(((SQLException) failure).getSQLState()).as(constraint).isIn("23514", "23505");
        assertThat(failure.getMessage()).as(constraint).contains(constraint);
    }

    @Test
    void v4AddsTheInvitationTableWithEveryRuleEnforcedByTheDatabaseAndLeavesV3DataAlone() throws Exception {
        String schema = PREFIX + HexFormat.of().formatHex(randomBytes(6));
        assertThat(schema).matches(PREFIX + "[0-9a-f]{12}");
        try (Connection c = connect()) {
            exec(c, "CREATE SCHEMA " + schema);
            try {
                assertThat(flyway(schema, "3").migrate().migrationsExecuted).isEqualTo(3);
                exec(c, "SET search_path TO " + schema);
                UUID owner = UUID.randomUUID();
                UUID member = UUID.randomUUID();
                UUID other = UUID.randomUUID();
                for (UUID u : List.of(owner, member, other)) {
                    exec(c, "INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", u, u + "@example.com");
                }
                UUID tripA = UUID.randomUUID();
                UUID tripB = UUID.randomUUID();
                c.setAutoCommit(false);
                for (UUID t : List.of(tripA, tripB)) {
                    exec(c, "INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                            + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-01-01', date '2027-01-02')", t, owner);
                    exec(c, "INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'OWNER')", t, owner);
                }
                exec(c, "INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", tripA, member);
                c.commit();
                c.setAutoCommit(true);
                var tripsBefore = query(c, "SELECT * FROM trips ORDER BY id");
                var membersBefore = query(c, "SELECT * FROM trip_members ORDER BY trip_id, user_id");
                assertThat(query(c, "SELECT to_regclass('" + schema + ".trip_invitations')::text AS t").get(0).get("t")).isNull();

                var result = flyway(schema, null).migrate();
                assertThat(result.success).isTrue();
                assertThat(result.migrationsExecuted).isEqualTo(1);
                assertThat(query(c, "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank"))
                        .extracting(r -> r.get("version") + ":" + r.get("success"))
                        .containsExactly("1:true", "2:true", "3:true", "4:true");
                assertThat(query(c, "SELECT * FROM trips ORDER BY id")).isEqualTo(tripsBefore);
                assertThat(query(c, "SELECT * FROM trip_members ORDER BY trip_id, user_id")).isEqualTo(membersBefore);
                assertThat(count(c, "trip_invitations")).isZero();
                assertThat(flyway(schema, null).migrate().migrationsExecuted).isZero();

                // ---- a valid row of every status is accepted
                insert(c, new Row(tripA, owner).with("invitee_email", "pending@example.com"));
                insert(c, new Row(tripA, owner).with("invitee_email", "declined@example.com")
                        .terminal("DECLINED", "2030-01-02 00:00:00+00"));
                insert(c, new Row(tripA, owner).with("invitee_email", "revoked@example.com")
                        .terminal("REVOKED", "2030-01-01 00:00:00+00")); // responded_at = created_at is allowed
                insert(c, new Row(tripA, owner).with("invitee_email", "expired@example.com")
                        .terminal("EXPIRED", "2030-01-08 00:00:00+00")); // the lazy flip: responded_at = expires_at
                insert(c, new Row(tripA, owner).with("invitee_email", "accepted@example.com")
                        .terminal("ACCEPTED", "2030-01-02 00:00:00+00").with("accepted_by", member));
                assertThat(count(c, "trip_invitations")).isEqualTo(5);
                // defaults: id generated, status PENDING, created_at = last_sent_at
                exec(c, "INSERT INTO trip_invitations (trip_id, invitee_email, invited_by, expires_at) "
                        + "VALUES (?, 'defaults@example.com', ?, now() + interval '7 days')", tripB, owner);
                assertThat(query(c, "SELECT id IS NOT NULL AS has_id, status, created_at = last_sent_at AS same, "
                        + "responded_at IS NULL AS open FROM trip_invitations WHERE invitee_email = 'defaults@example.com'"))
                        .singleElement().satisfies(r -> assertThat(r).containsEntry("has_id", true)
                                .containsEntry("status", "PENDING").containsEntry("same", true).containsEntry("open", true));
                exec(c, "DELETE FROM trip_invitations WHERE invitee_email = 'defaults@example.com'");

                // ---- every CHECK, one violation at a time (CHECKs are evaluated in name order, so each bad row
                // breaks exactly the rule under test)
                assertRejectedBy(c, new Row(tripB, owner).terminal("BOGUS", "2030-01-02 00:00:00+00"),
                        "trip_invitations_status_check");
                for (String bad : new String[] {"a b@example.com", " a@example.com", "a@example.com ", "a\t@example.com",
                        "a\n@example.com", "a@exa\rmple.com"}) {
                    assertRejectedBy(c, new Row(tripB, owner).with("invitee_email", bad), "trip_invitations_email_whitespace_check");
                }
                for (String bad : new String[] {"nodomain", "a@@b.com", "a@b@c.com", "@example.com", "alice@"}) {
                    assertRejectedBy(c, new Row(tripB, owner).with("invitee_email", bad), "trip_invitations_email_at_check");
                }
                assertRejectedBy(c, new Row(tripB, owner).with("invitee_email", "Alice@example.com"),
                        "trip_invitations_email_lowercase_check");
                assertRejectedBy(c, new Row(tripB, owner).with("invitee_email", "alice@Example.com"),
                        "trip_invitations_email_lowercase_check");
                assertRejectedBy(c, new Row(tripB, owner).with("invitee_email", ""), "trip_invitations_email_at_check");
                // 1..2 characters fail the shape rule first (CHECKs run in name order); the length rule exists too
                assertThat(query(c, "SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = "
                        + "'trip_invitations_email_length_check'").get(0).get("d").toString())
                        .contains(">= 3").contains("<= 320");
                Throwable tooLong = catchThrowable(() -> insert(c, new Row(tripB, owner)
                        .with("invitee_email", "a@" + "b".repeat(319))));
                assertThat(tooLong).isInstanceOf(SQLException.class);
                assertThat(((SQLException) tooLong).getSQLState()).isEqualTo("22001"); // varchar(320)
                insert(c, new Row(tripB, owner).with("invitee_email", "a@" + "b".repeat(318))); // exactly 320
                exec(c, "DELETE FROM trip_invitations WHERE trip_id = ?", tripB);
                insert(c, new Row(tripB, owner).with("invitee_email", "a@b")); // exactly 3
                exec(c, "DELETE FROM trip_invitations WHERE trip_id = ?", tripB);
                insert(c, new Row(tripB, owner).with("invitee_email", "\u00fcn\u00ef@ex\u00e4mple.\u4e2d\u56fd")); // non-ASCII is fine
                exec(c, "DELETE FROM trip_invitations WHERE trip_id = ?", tripB);

                assertRejectedBy(c, new Row(tripB, owner).with("created_at", "2030-01-01 00:00:00+00")
                        .with("last_sent_at", "2029-12-31 23:59:59+00"), "trip_invitations_sent_after_created_check");
                assertRejectedBy(c, new Row(tripB, owner).with("expires_at", "2030-01-01 00:00:00+00"),
                        "trip_invitations_expiry_check"); // expires_at = last_sent_at
                assertRejectedBy(c, new Row(tripB, owner).with("expires_at", "2029-12-01 00:00:00+00"),
                        "trip_invitations_expiry_check");
                assertRejectedBy(c, new Row(tripB, owner).with("responded_at", "2030-01-02 00:00:00+00"),
                        "trip_invitations_pending_response_check"); // PENDING with a response time
                assertRejectedBy(c, new Row(tripB, owner).terminal("REVOKED", null),
                        "trip_invitations_pending_response_check"); // closed without a response time
                assertRejectedBy(c, new Row(tripB, owner).terminal("REVOKED", "2029-12-31 23:59:59+00"),
                        "trip_invitations_responded_after_created_check");
                assertRejectedBy(c, new Row(tripB, owner).terminal("ACCEPTED", "2030-01-02 00:00:00+00"),
                        "trip_invitations_accepted_by_check"); // ACCEPTED without accepted_by
                assertRejectedBy(c, new Row(tripB, owner).terminal("DECLINED", "2030-01-02 00:00:00+00")
                        .with("accepted_by", member), "trip_invitations_accepted_by_check");
                assertThat(count(c, "trip_invitations WHERE trip_id = '" + tripB + "'")).isZero();

                // ---- partial unique index: one PENDING per (trip, email)
                insert(c, new Row(tripB, owner));
                assertRejectedBy(c, new Row(tripB, owner), "trip_invitations_one_pending_idx");
                assertRejectedBy(c, new Row(tripB, other), "trip_invitations_one_pending_idx"); // whoever invited
                for (String status : new String[] {"ACCEPTED", "DECLINED", "REVOKED", "EXPIRED"}) {
                    Row terminal = new Row(tripB, owner).terminal(status, "2030-01-02 00:00:00+00");
                    if (status.equals("ACCEPTED")) {
                        terminal.with("accepted_by", member);
                    }
                    insert(c, terminal); // any number of finished invitations for the same email
                    insert(c, terminal);
                }
                assertThat(count(c, "trip_invitations WHERE trip_id = '" + tripB + "' AND status = 'PENDING'")).isEqualTo(1);
                insert(c, new Row(tripA, owner)); // same email on ANOTHER trip is fine (tripA had other emails)
                assertRejectedBy(c, new Row(tripA, owner), "trip_invitations_one_pending_idx");
                // the slot frees when the pending one is revoked / expired
                exec(c, "UPDATE trip_invitations SET status = 'REVOKED', responded_at = GREATEST(clock_timestamp(), "
                        + "created_at) WHERE trip_id = ? AND status = 'PENDING'", tripB);
                insert(c, new Row(tripB, owner));
                exec(c, "UPDATE trip_invitations SET status = 'EXPIRED', responded_at = expires_at "
                        + "WHERE trip_id = ? AND status = 'PENDING'", tripB);
                insert(c, new Row(tripB, owner));
                // ON CONFLICT inference works with this index (what the application's INSERT relies on)
                exec(c, "INSERT INTO trip_invitations (trip_id, invitee_email, invited_by, expires_at) "
                        + "VALUES (?, 'alice@example.com', ?, now() + interval '7 days') "
                        + "ON CONFLICT (trip_id, invitee_email) WHERE status = 'PENDING' DO NOTHING", tripB, owner);
                assertThat(count(c, "trip_invitations WHERE trip_id = '" + tripB + "' AND status = 'PENDING'")).isEqualTo(1);

                // ---- revoke and lazy expiry inside the transaction that created the row (now() = transaction start)
                c.setAutoCommit(false);
                exec(c, "INSERT INTO trip_invitations (trip_id, invitee_email, invited_by, expires_at) "
                        + "VALUES (?, 'same-tx@example.com', ?, now() + interval '7 days')", tripB, owner);
                exec(c, "UPDATE trip_invitations SET status = 'REVOKED', responded_at = GREATEST(clock_timestamp(), "
                        + "created_at) WHERE trip_id = ? AND invitee_email = 'same-tx@example.com'", tripB);
                exec(c, "INSERT INTO trip_invitations (trip_id, invitee_email, invited_by, expires_at) "
                        + "VALUES (?, 'same-tx2@example.com', ?, now() + interval '7 days')", tripB, owner);
                exec(c, "UPDATE trip_invitations SET status = 'REVOKED', responded_at = now() "
                        + "WHERE trip_id = ? AND invitee_email = 'same-tx2@example.com'", tripB); // equal is allowed too
                c.commit();
                c.setAutoCommit(true);

                // ---- foreign keys: trip cascade; user keys have none
                assertThat(query(c, "SELECT conname, confdeltype FROM pg_constraint WHERE conrelid = "
                        + "'trip_invitations'::regclass AND contype = 'f' ORDER BY conname"))
                        .extracting(r -> r.get("conname") + ":" + r.get("confdeltype"))
                        .containsExactly("trip_invitations_accepted_by_fk:a", "trip_invitations_invited_by_fk:a",
                                "trip_invitations_trip_fk:c");
                Throwable deleteInviter = catchThrowable(() -> exec(c, "DELETE FROM users WHERE id = ?", owner));
                assertThat(deleteInviter).isInstanceOf(SQLException.class);
                assertThat(((SQLException) deleteInviter).getSQLState()).isEqualTo("23503");
                Throwable deleteAcceptor = catchThrowable(() -> exec(c, "DELETE FROM trip_members WHERE user_id = ?", member));
                assertThat(deleteAcceptor).isNull(); // members can leave; their accepted invitation stays as history
                Throwable deleteAcceptingUser = catchThrowable(() -> exec(c, "DELETE FROM users WHERE id = ?", member));
                assertThat(((SQLException) deleteAcceptingUser).getSQLState()).isEqualTo("23503"); // accepted_by, no cascade
                Throwable unknownInviter = catchThrowable(() -> insert(c, new Row(tripB, UUID.randomUUID())
                        .with("invitee_email", "ghost@example.com")));
                assertThat(((SQLException) unknownInviter).getSQLState()).isEqualTo("23503");
                Throwable unknownTrip = catchThrowable(() -> insert(c, new Row(UUID.randomUUID(), owner)
                        .with("invitee_email", "ghost@example.com")));
                assertThat(((SQLException) unknownTrip).getSQLState()).isEqualTo("23503");

                long onTripB = count(c, "trip_invitations WHERE trip_id = '" + tripB + "'");
                long onTripA = count(c, "trip_invitations WHERE trip_id = '" + tripA + "'");
                assertThat(onTripB).isPositive();
                exec(c, "DELETE FROM trips WHERE id = ?", tripB);
                assertThat(count(c, "trip_invitations WHERE trip_id = '" + tripB + "'")).isZero();
                assertThat(count(c, "trip_invitations WHERE trip_id = '" + tripA + "'")).isEqualTo(onTripA); // untouched

                // ---- indexes
                assertThat(query(c, "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'trip_invitations' "
                        + "AND schemaname = '" + schema + "' AND indexname <> 'trip_invitations_pkey' ORDER BY indexname"))
                        .satisfiesExactly(
                                r -> {
                                    assertThat(r.get("indexname")).isEqualTo("trip_invitations_one_pending_idx");
                                    assertThat(r.get("indexdef").toString()).contains("UNIQUE", "(trip_id, invitee_email)",
                                            "WHERE ((status)::text = 'PENDING'::text)");
                                },
                                r -> {
                                    assertThat(r.get("indexname")).isEqualTo("trip_invitations_pending_invitee_idx");
                                    assertThat(r.get("indexdef").toString()).contains("(invitee_email, created_at DESC, id)",
                                            "WHERE ((status)::text = 'PENDING'::text)").doesNotContain("UNIQUE");
                                },
                                r -> {
                                    assertThat(r.get("indexname")).isEqualTo("trip_invitations_trip_sent_idx");
                                    assertThat(r.get("indexdef").toString()).contains("(trip_id, last_sent_at DESC)");
                                });
            } finally {
                dropOwnScratchSchema(c, schema);
            }
        }
        try (Connection c = connect()) {
            assertThat(count(c, "pg_namespace WHERE nspname = '" + schema + "'")).isZero();
        }
    }

    /** Only ever drops the schema this test created (name generated above, checked against the pattern). */
    private static void dropOwnScratchSchema(Connection c, String schema) throws Exception {
        assertThat(schema).matches(PREFIX + "[0-9a-f]{12}");
        c.setAutoCommit(true);
        exec(c, "DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    }

    private static byte[] randomBytes(int n) {
        byte[] bytes = new byte[n];
        ThreadLocalRandom.current().nextBytes(bytes);
        return bytes;
    }
}
