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
 * V5 applied on top of V4 data: a throwaway schema (v5_scratch_ + 12 random hex digits, created and dropped by this
 * test inside the guarded test database, see {@link TestDatabase}) is migrated to V4 with Flyway, seeded with
 * legacy invitations of every status (plus one defensive row with last_sent_at after created_at), then migrated to
 * V5. Shows: one CREATE event per legacy invitation at created_at, the hourly window equivalent right after the
 * migration, V4 data untouched, the CHECK/FK/cascade behaviour and the Flyway history. No Spring context.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class InvitationSendsMigrationTest {

    private static final String PREFIX = "v5_scratch_";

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

    private static long count(Connection c, String fromAndWhere) throws Exception {
        return (Long) query(c, "SELECT count(*) AS n FROM " + fromAndWhere).get(0).get("n");
    }

    /** A legacy invitation created {@code agoSeconds} ago, terminal ones responded to at their creation instant. */
    private static UUID legacy(Connection c, UUID trip, UUID inviter, String status, int agoSeconds, Integer resentAgoSeconds)
            throws Exception {
        UUID id = UUID.randomUUID();
        exec(c, """
                INSERT INTO trip_invitations (id, trip_id, invitee_email, invited_by, status, created_at, last_sent_at,
                    expires_at, responded_at, accepted_by)
                SELECT ?, ?, ?, ?, ?, t, COALESCE(r, t), now() + interval '7 days',
                    CASE WHEN ? = 'PENDING' THEN NULL ELSE t END, CASE WHEN ? = 'ACCEPTED' THEN CAST(? AS uuid) END
                FROM (SELECT now() - make_interval(secs => ?) AS t,
                             CASE WHEN CAST(? AS int) IS NULL THEN NULL
                                  ELSE now() - make_interval(secs => CAST(? AS int)) END AS r) x
                """, id, trip, id + "@example.com", inviter, status, status, status, inviter.toString(),
                (double) agoSeconds, resentAgoSeconds, resentAgoSeconds);
        return id;
    }

    @Test
    void v5BackfillsOneCreateEventPerLegacyInvitationAndKeepsTheHourlyWindowEquivalent() throws Exception {
        String schema = PREFIX + HexFormat.of().formatHex(randomBytes(6));
        assertThat(schema).matches(PREFIX + "[0-9a-f]{12}");
        try (Connection c = connect()) {
            exec(c, "CREATE SCHEMA " + schema);
            try {
                assertThat(flyway(schema, "4").migrate().migrationsExecuted).isEqualTo(4);
                exec(c, "SET search_path TO " + schema);
                UUID owner = UUID.randomUUID();
                exec(c, "INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", owner, owner + "@example.com");
                UUID tripA = UUID.randomUUID();
                UUID tripB = UUID.randomUUID();
                c.setAutoCommit(false);
                for (UUID t : List.of(tripA, tripB)) {
                    exec(c, "INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                            + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-01-01', date '2027-01-02')", t, owner);
                    exec(c, "INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'OWNER')", t, owner);
                }
                c.commit();
                c.setAutoCommit(true);

                // legacy data: terminal rows of every kind, inside and outside the hour window, last_sent_at = created_at
                List<UUID> legacy = new ArrayList<>();
                int[] agos = {60, 600, 3500, 3700, 90000};
                String[] statuses = {"PENDING", "REVOKED", "DECLINED", "EXPIRED", "ACCEPTED"};
                for (int i = 0; i < agos.length; i++) {
                    legacy.add(legacy(c, tripA, owner, statuses[i], agos[i], null));
                }
                legacy.add(legacy(c, tripB, owner, "REVOKED", 120, null));
                UUID defensive = legacy(c, tripB, owner, "PENDING", 7200, 300); // last_sent_at > created_at (V4 allows it)
                long windowBefore = count(c, "trip_invitations WHERE trip_id = '" + tripA
                        + "' AND last_sent_at > now() - interval '1 hour'");
                var invitationsBefore = query(c, "SELECT * FROM trip_invitations ORDER BY id");
                var tripsBefore = query(c, "SELECT * FROM trips ORDER BY id");
                assertThat(query(c, "SELECT to_regclass('" + schema + ".trip_invitation_sends')::text AS t").get(0).get("t"))
                        .isNull();

                var result = flyway(schema, "5").migrate(); // V5 only: later migrations have their own tests

                assertThat(result.success).isTrue();
                assertThat(result.migrationsExecuted).isEqualTo(1);
                assertThat(query(c, "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank"))
                        .extracting(r -> r.get("version") + ":" + r.get("success"))
                        .containsExactly("1:true", "2:true", "3:true", "4:true", "5:true");
                assertThat(flyway(schema, "5").migrate().migrationsExecuted).isZero();

                // V4 data untouched
                assertThat(query(c, "SELECT * FROM trip_invitations ORDER BY id")).isEqualTo(invitationsBefore);
                assertThat(query(c, "SELECT * FROM trips ORDER BY id")).isEqualTo(tripsBefore);

                // exactly one CREATE per legacy invitation, sent_at = created_at
                for (UUID id : legacy) {
                    assertThat(query(c, "SELECT s.kind, s.sent_at = i.created_at AS same, s.trip_id = i.trip_id AS trip_ok "
                            + "FROM trip_invitation_sends s JOIN trip_invitations i ON i.id = s.invitation_id "
                            + "WHERE i.id = '" + id + "'")).singleElement().satisfies(r -> assertThat(r)
                            .containsEntry("kind", "CREATE").containsEntry("same", true).containsEntry("trip_ok", true));
                }
                // the defensive row: CREATE at created_at plus a RESEND at last_sent_at
                assertThat(query(c, "SELECT s.kind, s.sent_at = i.created_at AS at_created, s.sent_at = i.last_sent_at AS at_last "
                        + "FROM trip_invitation_sends s JOIN trip_invitations i ON i.id = s.invitation_id "
                        + "WHERE i.id = '" + defensive + "' ORDER BY s.kind"))
                        .extracting(r -> r.get("kind") + ":" + r.get("at_created") + ":" + r.get("at_last"))
                        .containsExactly("CREATE:true:false", "RESEND:false:true");
                assertThat(count(c, "trip_invitation_sends")).isEqualTo(legacy.size() + 2);

                // hourly window equivalent right after the migration (no reset, no loosening)
                assertThat(count(c, "trip_invitation_sends WHERE trip_id = '" + tripA
                        + "' AND sent_at > now() - interval '1 hour'")).isEqualTo(windowBefore).isEqualTo(3);

                // ---- schema rules
                UUID inv = legacy.get(1);
                for (String bad : new String[] {"BOGUS", "create", ""}) {
                    Throwable kind = catchThrowable(() -> exec(c, "INSERT INTO trip_invitation_sends "
                            + "(trip_id, invitation_id, sent_at, kind) VALUES (?, ?, now(), ?)", tripA, inv, bad));
                    assertThat(kind).isInstanceOf(SQLException.class);
                    assertThat(((SQLException) kind).getSQLState()).isEqualTo("23514");
                    assertThat(kind.getMessage()).contains("trip_invitation_sends_kind_check");
                }
                Throwable noTime = catchThrowable(() -> exec(c, "INSERT INTO trip_invitation_sends "
                        + "(trip_id, invitation_id, sent_at, kind) VALUES (?, ?, NULL, 'RESEND')", tripA, inv));
                assertThat(((SQLException) noTime).getSQLState()).isEqualTo("23502");
                Throwable unknownInvitation = catchThrowable(() -> exec(c, "INSERT INTO trip_invitation_sends "
                        + "(trip_id, invitation_id, sent_at, kind) VALUES (?, ?, now(), 'RESEND')", tripA, UUID.randomUUID()));
                assertThat(((SQLException) unknownInvitation).getSQLState()).isEqualTo("23503");
                Throwable unknownTrip = catchThrowable(() -> exec(c, "INSERT INTO trip_invitation_sends "
                        + "(trip_id, invitation_id, sent_at, kind) VALUES (?, ?, now(), 'RESEND')", UUID.randomUUID(), inv));
                assertThat(((SQLException) unknownTrip).getSQLState()).isEqualTo("23503");
                exec(c, "INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind) "
                        + "VALUES (?, ?, now(), 'RESEND')", tripA, inv); // valid, id generated
                assertThat(query(c, "SELECT id IS NOT NULL AS has_id FROM trip_invitation_sends WHERE invitation_id = '"
                        + inv + "' AND kind = 'RESEND'")).singleElement().satisfies(r -> assertThat(r).containsEntry("has_id", true));

                // ---- indexes
                assertThat(query(c, "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'trip_invitation_sends' "
                        + "AND schemaname = '" + schema + "' AND indexname <> 'trip_invitation_sends_pkey' ORDER BY indexname"))
                        .satisfiesExactly(
                                r -> {
                                    assertThat(r.get("indexname")).isEqualTo("trip_invitation_sends_invitation_idx");
                                    assertThat(r.get("indexdef").toString()).contains("(invitation_id)");
                                },
                                r -> {
                                    assertThat(r.get("indexname")).isEqualTo("trip_invitation_sends_trip_sent_idx");
                                    assertThat(r.get("indexdef").toString()).contains("(trip_id, sent_at DESC)");
                                });

                // ---- cascades: invitation -> sends, trip -> invitations -> sends; other trips untouched
                long sendsOfInv = count(c, "trip_invitation_sends WHERE invitation_id = '" + inv + "'");
                long total = count(c, "trip_invitation_sends");
                exec(c, "DELETE FROM trip_invitations WHERE id = ?", inv);
                assertThat(count(c, "trip_invitation_sends WHERE invitation_id = '" + inv + "'")).isZero();
                assertThat(count(c, "trip_invitation_sends")).isEqualTo(total - sendsOfInv);
                long onTripA = count(c, "trip_invitation_sends WHERE trip_id = '" + tripA + "'");
                long onTripB = count(c, "trip_invitation_sends WHERE trip_id = '" + tripB + "'");
                assertThat(onTripB).isPositive();
                exec(c, "DELETE FROM trips WHERE id = ?", tripB);
                assertThat(count(c, "trip_invitation_sends WHERE trip_id = '" + tripB + "'")).isZero();
                assertThat(count(c, "trip_invitation_sends WHERE trip_id = '" + tripA + "'")).isEqualTo(onTripA);
                assertThat(count(c, "trip_invitation_sends s LEFT JOIN trip_invitations i ON i.id = s.invitation_id "
                        + "WHERE i.id IS NULL")).as("no orphan send events").isZero();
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
