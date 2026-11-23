package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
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
 * V3 applied to LEGACY data: a throwaway schema is migrated to V2 with Flyway (target=2), seeded with trips
 * the way the application created them before memberships existed, then migrated to V3. No Spring context and
 * no Docker; it runs on the guarded test database ({@link TestDatabase}) inside ONE uniquely named scratch
 * schema (v3_scratch_ + 12 random hex digits) that this test creates and drops (CASCADE) itself; nothing in
 * the shared schemas is touched. Flyway runs the real migration files from the classpath, each migration in
 * its own transaction (so this also proves V3, including the backfill and the ALTER TABLEs, works in one
 * transaction).
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class TripMembersMigrationTest {

    private static final String PREFIX = "v3_scratch_";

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
            assertThat(rs.getString(1)).isEqualTo(s.databaseName()); // never anything but the guarded database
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
                Map<String, Object> row = new java.util.LinkedHashMap<>();
                for (int i = 1; i <= meta.getColumnCount(); i++) {
                    row.put(meta.getColumnName(i), rs.getObject(i));
                }
                rows.add(row);
            }
        }
        return rows;
    }

    @Test
    void legacyTripsGetExactlyOneOwnerMembershipEachDataIsPreservedAndTripsStayReadable() throws Exception {
        String schema = PREFIX + HexFormat.of().formatHex(randomBytes(6));
        assertThat(schema).matches(PREFIX + "[0-9a-f]{12}");
        try (Connection c = connect()) {
            exec(c, "CREATE SCHEMA " + schema);
            try {
                // ---- legacy state: schema at V2
                var toV2 = flyway(schema, "2").migrate();
                assertThat(toV2.migrationsExecuted).isEqualTo(2);
                assertThat(query(c, "SELECT to_regclass('" + schema + ".trip_members')::text AS t").get(0).get("t")).isNull();

                UUID alice = UUID.randomUUID();
                UUID bob = UUID.randomUUID();
                UUID carol = UUID.randomUUID(); // a user without trips
                for (UUID u : List.of(alice, bob, carol)) {
                    exec(c, "INSERT INTO " + schema + ".users (id, email, display_name) VALUES (?, ?, ?)",
                            u, u + "@example.com", "U" + u.toString().substring(0, 4));
                }
                UUID t1 = UUID.randomUUID();
                UUID t2 = UUID.randomUUID();
                UUID t3 = UUID.randomUUID();
                String insertTrip = "INSERT INTO " + schema + ".trips (id, owner_id, name, destination_city, "
                        + "destination_country, start_date, end_date, description, created_at, updated_at) "
                        + "VALUES (?, ?, ?, 'City', 'PT', date '2027-01-01', date '2027-01-10', ?, "
                        + "?::timestamptz, ?::timestamptz)";
                exec(c, insertTrip, t1, alice, "Alice one", "Notes", "2020-05-05 10:00:00+02", "2021-06-06 01:02:03.456789+00");
                exec(c, insertTrip, t2, alice, "Alice two", null, "2024-12-31 23:59:59.999999-05", "2024-12-31 23:59:59.999999-05");
                exec(c, insertTrip, t3, bob, "Bob one", "😀", "2026-02-28 12:00:00+00", "2026-03-01 00:00:00+00");
                List<Map<String, Object>> legacy = query(c, "SELECT * FROM " + schema + ".trips ORDER BY id");
                assertThat(legacy).hasSize(3);

                // ---- migrate to V3 (the real file, one transaction, backfill before the constraint)
                var toV3 = flyway(schema, "3").migrate();
                assertThat(toV3.migrationsExecuted).isEqualTo(1);
                assertThat(toV3.success).isTrue();
                assertThat(query(c, "SELECT version, success FROM " + schema + ".flyway_schema_history "
                        + "WHERE version = '3'")).singleElement().satisfies(r -> assertThat(r.get("success")).isEqualTo(true));

                // one OWNER row per trip, for the trip's owner, joined_at = created_at (same instant, same precision)
                List<Map<String, Object>> members = query(c, "SELECT trip_id, user_id, role, joined_at FROM "
                        + schema + ".trip_members ORDER BY trip_id");
                assertThat(members).hasSize(3);
                assertThat(members).extracting(m -> m.get("role")).containsOnly("OWNER");
                for (Map<String, Object> trip : legacy) {
                    Map<String, Object> member = members.stream().filter(m -> m.get("trip_id").equals(trip.get("id")))
                            .findFirst().orElseThrow();
                    assertThat(member.get("user_id")).isEqualTo(trip.get("owner_id"));
                    assertThat(instant(member.get("joined_at"))).isEqualTo(instant(trip.get("created_at")));
                }
                assertThat(query(c, "SELECT count(*) AS n FROM (SELECT trip_id FROM " + schema
                        + ".trip_members WHERE role = 'OWNER' GROUP BY trip_id HAVING count(*) = 1) x").get(0).get("n"))
                        .isEqualTo(3L);

                // legacy data is unchanged (every V2 column, exactly), and the extra column is the constant OWNER
                List<Map<String, Object>> after = query(c, "SELECT id, owner_id, name, destination_city, destination_country, "
                        + "start_date, end_date, description, created_at, updated_at FROM " + schema + ".trips ORDER BY id");
                assertThat(after).isEqualTo(legacy);
                assertThat(query(c, "SELECT DISTINCT owner_role FROM " + schema + ".trips")).singleElement()
                        .satisfies(r -> assertThat(r.get("owner_role")).isEqualTo("OWNER"));

                // trips stay readable through the membership join (what the application's queries do)
                assertThat(query(c, "SELECT t.id FROM " + schema + ".trips t JOIN " + schema
                        + ".trip_members m ON m.trip_id = t.id WHERE m.user_id = '" + alice + "' ORDER BY t.id"))
                        .extracting(r -> r.get("id")).containsExactlyInAnyOrder(t1, t2);
                assertThat(query(c, "SELECT t.id FROM " + schema + ".trips t JOIN " + schema
                        + ".trip_members m ON m.trip_id = t.id WHERE m.user_id = '" + carol + "'")).isEmpty();

                // the consistency constraint exists, is validated and was added after the backfill
                assertThat(query(c, "SELECT convalidated, condeferrable, condeferred FROM pg_constraint WHERE conname = "
                        + "'trips_owner_member_fk' AND connamespace = '" + schema + "'::regnamespace").get(0))
                        .containsEntry("convalidated", true).containsEntry("condeferrable", true)
                        .containsEntry("condeferred", true);

                // and it is live on legacy rows: their owner rows cannot be removed
                c.setAutoCommit(true);
                org.assertj.core.api.Assertions.assertThatThrownBy(() -> exec(c, "DELETE FROM " + schema
                        + ".trip_members WHERE trip_id = ?", t1)).hasMessageContaining("trips_owner_member_fk");
                // a legacy trip can still be deleted, with its membership
                exec(c, "DELETE FROM " + schema + ".trips WHERE id = ?", t3);
                assertThat(query(c, "SELECT count(*) AS n FROM " + schema + ".trip_members").get(0).get("n")).isEqualTo(2L);
                // migrating again is a no-op
                assertThat(flyway(schema, "3").migrate().migrationsExecuted).isZero();
            } finally {
                dropOwnScratchSchema(c, schema);
            }
        }
        try (Connection c = connect()) {
            assertThat(query(c, "SELECT count(*) AS n FROM pg_namespace WHERE nspname = '" + schema + "'").get(0).get("n"))
                    .isEqualTo(0L);
        }
    }

    @Test
    void migratingAnEmptyLegacySchemaToV3Works() throws Exception {
        String schema = PREFIX + HexFormat.of().formatHex(randomBytes(6));
        try (Connection c = connect()) {
            exec(c, "CREATE SCHEMA " + schema);
            try {
                flyway(schema, "2").migrate();
                var result = flyway(schema, "3").migrate(); // V3 only: later migrations have their own tests
                assertThat(result.success).isTrue();
                assertThat(query(c, "SELECT count(*) AS n FROM " + schema + ".trip_members").get(0).get("n")).isEqualTo(0L);
            } finally {
                dropOwnScratchSchema(c, schema);
            }
        }
    }

    /**
     * The LOCK TABLE in V3: while the migration transaction is open (the real file's SQL, run on one
     * connection without committing) no other session can write to trips; a writer that was already waiting
     * proceeds only after the commit, and is then governed by the deferred FK. Deterministic: the "blocked"
     * state is observed through lock_timeout (SQLSTATE 55P03) and pg_stat_activity (wait_event_type = Lock),
     * never through sleeps.
     */
    @Test
    void v3LocksTripsAgainstConcurrentWritesUntilItCommitsThenTheDeferredForeignKeyApplies() throws Exception {
        String schema = PREFIX + HexFormat.of().formatHex(randomBytes(6));
        String v3Sql;
        try (var in = TripMembersMigrationTest.class.getResourceAsStream("/db/migration/V3__create_trip_members.sql")) {
            v3Sql = new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        }
        assertThat(v3Sql).contains("LOCK TABLE trips IN SHARE ROW EXCLUSIVE MODE");
        Connection admin = connect();
        Connection migration = connect();
        Connection writer = connect();
        Connection probe = connect();
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            exec(admin, "CREATE SCHEMA " + schema);
            flyway(schema, "2").migrate();
            UUID owner = UUID.randomUUID();
            exec(admin, "INSERT INTO " + schema + ".users (id, email, display_name) VALUES (?, ?, 'O')",
                    owner, owner + "@example.com");
            String insertTrip = "INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                    + "start_date, end_date) VALUES (?, ?, 'T', 'City', 'PT', date '2027-01-01', date '2027-01-02')";
            UUID legacy = UUID.randomUUID();
            for (Connection c : List.of(migration, writer, probe)) {
                exec(c, "SET search_path TO " + schema);
            }
            exec(writer, insertTrip, legacy, owner);

            // the migration transaction is open: V3 executed, not committed
            migration.setAutoCommit(false);
            try (Statement st = migration.createStatement()) {
                st.execute(v3Sql);
            }

            // 1) a writer that cannot wait is refused: lock_timeout (55P03), not an insert
            exec(writer, "SET lock_timeout = '300ms'");
            UUID refused = UUID.randomUUID();
            var refusal = org.assertj.core.api.Assertions.catchThrowable(() -> exec(writer, insertTrip, refused, owner));
            assertThat(refusal).isInstanceOf(java.sql.SQLException.class);
            assertThat(((java.sql.SQLException) refusal).getSQLState()).isEqualTo("55P03");
            exec(writer, "SET lock_timeout = 0");
            exec(writer, "SET statement_timeout = '30s'"); // a bug must fail the test, not hang it

            // 2) a writer that waits is blocked on the lock while the migration transaction is open
            UUID waiting = UUID.randomUUID();
            int writerPid = ((Number) query(writer, "SELECT pg_backend_pid() AS pid").get(0).get("pid")).intValue();
            writer.setAutoCommit(false);
            var blockedInsert = pool.submit(() -> {
                exec(writer, insertTrip, waiting, owner);
                return null;
            });
            long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(20);
            boolean waitingOnLock = false;
            while (!waitingOnLock && System.nanoTime() < deadline) {
                waitingOnLock = !query(probe, "SELECT 1 FROM pg_stat_activity WHERE pid = " + writerPid
                        + " AND wait_event_type = 'Lock'").isEmpty();
                if (!waitingOnLock) {
                    assertThat(blockedInsert.isDone()).as("insert must not complete before the migration commits").isFalse();
                    Thread.onSpinWait();
                }
            }
            assertThat(waitingOnLock).as("writer waits on a lock held by the migration").isTrue();
            assertThat(blockedInsert.isDone()).isFalse();

            // 3) the migration commits; the waiting writer proceeds. It runs its trip insert and the owner row
            // in one transaction, which is what the new application does, and commits.
            migration.commit();
            blockedInsert.get(20, java.util.concurrent.TimeUnit.SECONDS);
            exec(writer, "INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'OWNER')", waiting, owner);
            writer.commit();
            writer.setAutoCommit(true);

            // 4) after V3 an OLD-build style insert (trip without owner row) is rejected at commit
            UUID oldBuild = UUID.randomUUID();
            var rejected = org.assertj.core.api.Assertions.catchThrowable(() -> exec(writer, insertTrip, oldBuild, owner));
            assertThat(rejected).hasMessageContaining("trips_owner_member_fk");

            assertThat(query(admin, "SELECT id FROM " + schema + ".trips ORDER BY id")).extracting(r -> r.get("id"))
                    .containsExactlyInAnyOrder(legacy, waiting); // refused and old-build trips never persisted
            assertThat(query(admin, "SELECT count(*) AS n FROM " + schema + ".trip_members").get(0).get("n"))
                    .isEqualTo(2L); // legacy backfilled + the waiting writer's own owner row
        } finally {
            pool.shutdownNow();
            for (Connection c : List.of(migration, writer, probe)) {
                try {
                    if (!c.getAutoCommit()) {
                        c.rollback();
                    }
                } catch (Exception ignored) {
                    // closing releases everything anyway
                }
                c.close();
            }
            try {
                dropOwnScratchSchema(admin, schema);
            } finally {
                admin.close();
            }
        }
    }

    /** Only ever drops the schema this test created (name generated above, checked against the pattern). */
    private static void dropOwnScratchSchema(Connection c, String schema) throws Exception {
        assertThat(schema).matches(PREFIX + "[0-9a-f]{12}");
        c.setAutoCommit(true);
        exec(c, "DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    }

    private static java.time.Instant instant(Object timestamp) {
        return timestamp instanceof OffsetDateTime o ? o.toInstant() : ((java.sql.Timestamp) timestamp).toInstant();
    }

    private static byte[] randomBytes(int n) {
        byte[] bytes = new byte[n];
        ThreadLocalRandom.current().nextBytes(bytes);
        return bytes;
    }
}
