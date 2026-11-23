package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

/**
 * V3 against the real schema: what the database itself guarantees about membership, independent of the
 * application code. Raw SQL only (autocommit = one transaction per statement, or an explicit transaction
 * through {@code tx}); the deferred owner-consistency constraint is checked at COMMIT, so the multi-statement
 * cases run in a transaction and expect the failure when it commits.
 */
@TripDbTest
class TripMembershipSchemaTest extends TripDbTestSupport {

    private static final String OWNER_FK = "trips_owner_member_fk";

    private void insertTripRow(UUID id, UUID owner) {
        jdbc.update("INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, end_date) "
                + "VALUES (?, ?, 'T', 'C', 'PT', date '2027-01-01', date '2027-01-02')", id, owner);
    }

    private void insertMemberRow(UUID trip, UUID user, String role) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, ?)", trip, user, role);
    }

    private void expectSqlState(Throwable thrown, String sqlState, String constraint) {
        assertThat(sqlState(thrown)).as(messages(thrown)).isEqualTo(sqlState);
        assertThat(messages(thrown)).contains(constraint);
    }

    // ---- shape

    @Test
    void tripMembersTableHasTheDesignedColumnsConstraintsAndIndexes() {
        List<Map<String, Object>> columns = jdbc.queryForList("""
                SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
                FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'trip_members' ORDER BY ordinal_position
                """);
        assertThat(columns).extracting(c -> c.get("column_name")).containsExactly("trip_id", "user_id", "role", "joined_at");
        assertThat(columns).extracting(c -> c.get("data_type"))
                .containsExactly("uuid", "uuid", "character varying", "timestamp with time zone");
        assertThat(columns).extracting(c -> c.get("character_maximum_length")).containsExactly(null, null, 10, null);
        assertThat(columns).extracting(c -> c.get("is_nullable")).containsOnly("NO");
        assertThat((String) columns.get(3).get("column_default")).containsIgnoringCase("now()");

        List<String> indexes = jdbc.queryForList("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() "
                + "AND tablename = 'trip_members'", String.class);
        assertThat(indexes).contains("trip_members_pkey", "trip_members_trip_user_role_key",
                "trip_members_one_owner_idx", "trip_members_user_trip_idx");
        String ownerIndex = jdbc.queryForObject("SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() "
                + "AND indexname = 'trip_members_one_owner_idx'", String.class);
        assertThat(ownerIndex).containsIgnoringCase("UNIQUE").contains("trip_id").contains("OWNER");

        Map<String, Object> fk = jdbc.queryForMap("SELECT condeferrable, condeferred, convalidated FROM pg_constraint "
                + "WHERE conname = ? AND conrelid = 'trips'::regclass", OWNER_FK);
        assertThat(fk).containsEntry("condeferrable", true).containsEntry("condeferred", true)
                .containsEntry("convalidated", true);
    }

    // ---- creation: owner row, atomicity, either order

    @Test
    void tripPlusOwnerRowInOneTransactionCommitsAndTheOwnerRowIsTheOnlyMember() {
        UUID owner = insertUser();
        UUID trip = UUID.randomUUID();

        tx.executeWithoutResult(s -> {
            insertTripRow(trip, owner);
            insertMemberRow(trip, owner, "OWNER");
        });

        assertThat(tripExists(trip)).isEqualTo(1);
        assertThat(memberRows(trip)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ?",
                String.class, trip, owner)).isEqualTo("OWNER");
    }

    @Test
    void oneStatementCreationInEitherCteShapeWorksBecauseTheCheckIsDeferred() {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01"); // WITH t AS (INSERT trips) INSERT trip_members
        assertThat(memberRows(trip)).isEqualTo(1);
    }

    @Test
    void theOwnerRowCannotBeInsertedBeforeItsTripBecauseTheMembershipFkToTripsIsImmediate() {
        UUID owner = insertUser();
        assertThatThrownBy(() -> tx.executeWithoutResult(s -> {
            insertMemberRow(UUID.randomUUID(), owner, "OWNER"); // trip does not exist yet
        })).satisfies(e -> expectSqlState(e, "23503", "trip_members_trip_id_fkey"));
    }

    @Test
    void aTripWithoutAnOwnerRowCannotCommitAndNothingIsStored() {
        UUID owner = insertUser();
        UUID trip = UUID.randomUUID();

        assertThatThrownBy(() -> tx.executeWithoutResult(s -> insertTripRow(trip, owner)))
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        assertThatThrownBy(() -> insertTripRow(trip, owner)) // autocommit: one statement, one transaction
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));

        assertThat(tripExists(trip)).isZero();
        assertThat(memberRows(trip)).isZero();
    }

    @Test
    void aTripWhoseOnlyMembershipIsAPlainMemberRowOrAnotherUsersOwnerRowCannotCommit() {
        UUID owner = insertUser();
        UUID other = insertUser();
        UUID asMember = UUID.randomUUID();
        UUID wrongOwner = UUID.randomUUID();

        assertThatThrownBy(() -> tx.executeWithoutResult(s -> {
            insertTripRow(asMember, owner);
            insertMemberRow(asMember, owner, "MEMBER");
        })).satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        assertThatThrownBy(() -> tx.executeWithoutResult(s -> {
            insertTripRow(wrongOwner, owner);
            insertMemberRow(wrongOwner, other, "OWNER"); // an OWNER row, but not for trips.owner_id
        })).satisfies(e -> expectSqlState(e, "23503", OWNER_FK));

        assertThat(tripExists(asMember)).isZero();
        assertThat(tripExists(wrongOwner)).isZero();
        assertThat(memberRows(asMember) + memberRows(wrongOwner)).isZero();
    }

    @Test
    void aFailingMembershipInsertRollsBackTheTripInTheSameTransaction() {
        UUID owner = insertUser();
        UUID trip = UUID.randomUUID();

        assertThatThrownBy(() -> tx.executeWithoutResult(s -> {
            insertTripRow(trip, owner);
            insertMemberRow(trip, UUID.randomUUID(), "OWNER"); // unknown user: FK violation
        })).satisfies(e -> expectSqlState(e, "23503", "trip_members_user_id_fkey"));

        assertThat(tripExists(trip)).isZero();
    }

    // ---- one OWNER per trip, role CHECK

    @Test
    void aSecondOwnerRowIsRejectedAndSoIsPromotingAMemberToOwner() {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, guest);

        assertThatThrownBy(() -> insertMemberRow(trip, insertUser(), "OWNER"))
                .satisfies(e -> expectSqlState(e, "23505", "trip_members_one_owner_idx"));
        assertThatThrownBy(() -> jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?", trip, guest))
                .satisfies(e -> expectSqlState(e, "23505", "trip_members_one_owner_idx"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_members WHERE trip_id = ? AND role = 'OWNER'",
                Integer.class, trip)).isEqualTo(1);
    }

    @Test
    void theRoleColumnOnlyAcceptsOwnerAndMemberAndAUserJoinsATripOnce() {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");

        for (String role : new String[] {"ADMIN", "owner", "member", "", " MEMBER"}) {
            assertThatThrownBy(() -> insertMemberRow(trip, guest, role))
                    .satisfies(e -> expectSqlState(e, "23514", "trip_members_role_check"));
        }
        assertThatThrownBy(() -> insertMemberRow(trip, guest, null)).isInstanceOf(DataIntegrityViolationException.class);
        addMember(trip, guest);
        assertThatThrownBy(() -> addMember(trip, guest)).satisfies(e -> expectSqlState(e, "23505", "trip_members_pkey"));
        assertThatThrownBy(() -> insertMemberRow(trip, owner, "MEMBER")) // the owner cannot also be a MEMBER
                .satisfies(e -> expectSqlState(e, "23505", "trip_members_pkey"));
    }

    @Test
    void membershipReferencesRealUsersAndAUserWithMembershipsCannotBeDeleted() {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, guest);

        assertThatThrownBy(() -> addMember(trip, UUID.randomUUID()))
                .satisfies(e -> expectSqlState(e, "23503", "trip_members_user_id_fkey"));
        assertThatThrownBy(() -> jdbc.update("DELETE FROM users WHERE id = ?", guest))
                .satisfies(e -> expectSqlState(e, "23503", "trip_members_user_id_fkey"));
    }

    // ---- the owner row is anchored to the trip

    @Test
    void theOwnerRowCannotBeDeletedWhileTheTripExistsAutocommitOrInATransaction() {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");

        assertThatThrownBy(() -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND role = 'OWNER'", trip))
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        assertThatThrownBy(() -> tx.executeWithoutResult(s ->
                jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, owner)))
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));

        assertThat(memberRows(trip)).isEqualTo(1);
        assertThat(tripExists(trip)).isEqualTo(1);
    }

    @Test
    void theOwnerRowCannotBeDemotedOrReassignedWhileTheTripExists() {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, guest);

        assertThatThrownBy(() -> jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND user_id = ?", trip, owner))
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        UUID stranger = insertUser();
        assertThatThrownBy(() -> jdbc.update("UPDATE trip_members SET user_id = ? WHERE trip_id = ? AND role = 'OWNER'", stranger, trip))
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        assertThatThrownBy(() -> jdbc.update("UPDATE trip_members SET user_id = ? WHERE trip_id = ? AND role = 'OWNER'", guest, trip))
                .satisfies(e -> expectSqlState(e, "23505", "trip_members_pkey")); // taken by the existing member
        assertThatThrownBy(() -> jdbc.update("UPDATE trip_members SET trip_id = ? WHERE trip_id = ? AND role = 'OWNER'",
                UUID.randomUUID(), trip)).isInstanceOf(DataIntegrityViolationException.class);

        assertThat(jdbc.queryForObject("SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ?",
                String.class, trip, owner)).isEqualTo("OWNER");
    }

    @Test
    void tripsOwnerIdCannotPointAtANonMemberOrAPlainMemberAndOwnerRoleIsNotWritable() {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID stranger = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, guest);

        assertThatThrownBy(() -> jdbc.update("UPDATE trips SET owner_id = ? WHERE id = ?", stranger, trip))
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        assertThatThrownBy(() -> jdbc.update("UPDATE trips SET owner_id = ? WHERE id = ?", guest, trip))
                .satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        assertThatThrownBy(() -> jdbc.update("UPDATE trips SET owner_role = 'MEMBER' WHERE id = ?", trip))
                .satisfies(e -> assertThat(messages(e)).contains("owner_role").contains("generated column"));

        assertThat(row(trip).get("owner_id")).isEqualTo(owner);
        assertThat(row(trip).get("owner_role")).isEqualTo("OWNER");
    }

    @Test
    void ownershipTransferInOneTransactionIsExpressibleButAHalfDoneTransferIsRejected() {
        UUID owner = insertUser();
        UUID heir = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, heir);

        assertThatThrownBy(() -> tx.executeWithoutResult(s -> { // demote + promote, but trips.owner_id forgotten
            jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND user_id = ?", trip, owner);
            jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?", trip, heir);
        })).satisfies(e -> expectSqlState(e, "23503", OWNER_FK));
        assertThat(row(trip).get("owner_id")).isEqualTo(owner);

        tx.executeWithoutResult(s -> {
            jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND user_id = ?", trip, owner);
            jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?", trip, heir);
            jdbc.update("UPDATE trips SET owner_id = ? WHERE id = ?", heir, trip);
        });
        assertThat(row(trip).get("owner_id")).isEqualTo(heir);
        assertThat(jdbc.queryForObject("SELECT user_id FROM trip_members WHERE trip_id = ? AND role = 'OWNER'",
                UUID.class, trip)).isEqualTo(heir);
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, owner); // now a plain member
    }

    // ---- deletion

    @Test
    void deletingATripDeletesItsMembersByCascadeAndKeepsTheUsers() {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        UUID keep = sqlTrip(owner, "2027-02-01");
        addMember(trip, guest);
        addMember(keep, guest);
        assertThat(memberRows(trip)).isEqualTo(2);

        assertThat(jdbc.update("DELETE FROM trips WHERE id = ?", trip)).isEqualTo(1); // autocommit, no explicit member delete

        assertThat(memberRows(trip)).isZero();
        assertThat(memberRows(keep)).isEqualTo(2); // other trips untouched
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE id IN (?, ?)", Integer.class, owner, guest)).isEqualTo(2);
    }

    @Test
    void aRolledBackTripDeletionKeepsTripAndMembers() {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, insertUser());

        assertThatThrownBy(() -> tx.executeWithoutResult(s -> {
            jdbc.update("DELETE FROM trips WHERE id = ?", trip);
            throw new IllegalStateException("roll back");
        })).isInstanceOf(IllegalStateException.class);

        assertThat(tripExists(trip)).isEqualTo(1);
        assertThat(memberRows(trip)).isEqualTo(2);
    }

    @Test
    void deletingTheOwnerRowAndThenTheTripInOneTransactionCommits() {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, insertUser());

        tx.executeWithoutResult(s -> {
            jdbc.update("DELETE FROM trip_members WHERE trip_id = ?", trip); // owner row first: deferred check
            jdbc.update("DELETE FROM trips WHERE id = ?", trip);
        });

        assertThat(tripExists(trip)).isZero();
        assertThat(memberRows(trip)).isZero();
    }

    @Test
    void aPlainMemberRowCanBeDeletedAtAnyTime() {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        addMember(trip, guest);

        assertThat(jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, guest)).isEqualTo(1);
        assertThat(memberRows(trip)).isEqualTo(1);
    }

    // ---- two connections

    /** A plain JDBC connection (never the application's pool), manual commit, to the guarded test database. */
    private static Connection openConnection() throws Exception {
        TestDatabase.Settings s = TestDatabase.settings();
        Properties props = new Properties();
        props.setProperty("user", s.username());
        props.setProperty("password", s.password());
        props.setProperty("connectTimeout", "10");
        props.setProperty("loginTimeout", "10");
        props.setProperty("socketTimeout", "60");
        Connection c = DriverManager.getConnection(s.url(), props);
        try {
            c.setAutoCommit(false);
            try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery("SELECT current_database()")) {
                rs.next();
                assertThat(rs.getString(1)).isEqualTo(s.databaseName());
            }
            return c;
        } catch (Throwable e) {
            c.close();
            throw e;
        }
    }

    private static void exec(Connection c, String sql, Object... args) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                ps.setObject(i + 1, args[i]);
            }
            ps.execute();
        }
    }

    private static int backendPid(Connection c) throws SQLException {
        try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery("SELECT pg_backend_pid()")) {
            rs.next();
            return rs.getInt(1);
        }
    }

    /** Blocks until some backend waits on a lock held by {@code holderPid} (bounded polling of the server). */
    private void awaitBlockedBy(int holderPid) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                + "AND wait_event_type = 'Lock' AND ? = ANY(pg_blocking_pids(pid))", Integer.class, holderPid) == 0) {
            assertThat(System.nanoTime()).as("nobody ever waited on the holder's lock").isLessThan(deadline);
            java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(10));
        }
    }

    @Test
    void aMemberInsertRacingWithTheTripDeletionFailsCleanlyWithAnFkViolation() throws Exception {
        UUID owner = insertUser();
        UUID guest = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try (Connection deleter = openConnection()) {
            exec(deleter, "DELETE FROM trips WHERE id = ?", trip); // uncommitted: holds the trip row
            int pid = backendPid(deleter);
            Future<Throwable> insert = pool.submit(() -> {
                try {
                    addMember(trip, guest); // would add a member to a trip that is being deleted
                    return null;
                } catch (Throwable t) {
                    return t;
                }
            });
            awaitBlockedBy(pid); // the insert really waits for the deleting transaction
            assertThat(insert.isDone()).isFalse();
            deleter.commit();

            Throwable failure = insert.get(30, TimeUnit.SECONDS);
            assertThat(failure).isNotNull();
            expectSqlState(failure, "23503", "trip_members_trip_id_fkey");
        } finally {
            pool.shutdownNow();
        }
        assertThat(tripExists(trip)).isZero();
        assertThat(memberRows(trip)).isZero();
    }

    /**
     * Raw SQL that deletes the OWNER row in one session while another deletes the trip is the one
     * combination PostgreSQL resolves with its deadlock detector (the application never deletes an OWNER row
     * by itself). Whatever it aborts, the integrity guarantee must hold: either the trip and its OWNER row
     * both exist, or neither does.
     */
    @Test
    void aSessionDeletingTheOwnerRowRacingWithATripDeletionNeverLeavesATripWithoutItsOwnerRow() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        ExecutorService pool = Executors.newSingleThreadExecutor();
        String s1Outcome;
        try (Connection s1 = openConnection()) {
            exec(s1, "DELETE FROM trip_members WHERE trip_id = ? AND role = 'OWNER'", trip); // holds the member row
            int pid = backendPid(s1);
            Future<Throwable> s2 = pool.submit(() -> {
                try {
                    return tx.execute(st -> {
                        jdbc.update("DELETE FROM trips WHERE id = ?", trip); // cascade waits for the member row
                        return null;
                    });
                } catch (Throwable t) {
                    return t;
                }
            });
            awaitBlockedBy(pid);
            try {
                s1.commit(); // runs the deferred owner check, which needs the trip row S2 is deleting
                s1Outcome = "committed";
            } catch (SQLException e) {
                s1Outcome = e.getSQLState();
                s1.rollback();
            }
            Throwable s2Failure = s2.get(30, TimeUnit.SECONDS);
            assertThat(s1Outcome).as("S1 either lost the race or failed the check").isIn("committed", "40P01", "23503");
            if (s2Failure != null) {
                assertThat(sqlState(s2Failure)).isIn("40P01", "23503");
            }
        } finally {
            pool.shutdownNow();
        }
        int trips = tripExists(trip);
        int owners = jdbc.queryForObject("SELECT count(*) FROM trip_members WHERE trip_id = ? AND role = 'OWNER'",
                Integer.class, trip);
        assertThat(trips).as("trip exists <=> its OWNER row exists (S1 " + s1Outcome + ")").isEqualTo(owners);
    }

    @Test
    void concurrentCreateAndDeleteOfTripsKeepTripsAndOwnerRowsInStep() throws Exception {
        UUID a = insertUser();
        UUID b = insertUser();
        List<java.util.concurrent.Callable<Integer>> tasks = new java.util.ArrayList<>();
        for (int i = 0; i < 8; i++) {
            UUID who = i % 2 == 0 ? a : b;
            tasks.add(() -> {
                UUID created = createdTrip(who);
                int deleted = statusOf(deleteTrip(who, created));
                createdTrip(who); // and one that stays
                return deleted;
            });
        }

        assertThat(runTogether(tasks)).containsOnly(204);

        for (UUID who : List.of(a, b)) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM trips WHERE owner_id = ?", Integer.class, who)).isEqualTo(4);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM trips t WHERE t.owner_id = ? AND NOT EXISTS ("
                    + "SELECT 1 FROM trip_members m WHERE m.trip_id = t.id AND m.user_id = t.owner_id AND m.role = 'OWNER')",
                    Integer.class, who)).isZero();
        }
    }

    @Test
    void joinedAtIsATimestampWithTimeZoneNotAWallClock() {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        OffsetDateTime joined = jdbc.queryForObject("SELECT joined_at FROM trip_members WHERE trip_id = ?",
                OffsetDateTime.class, trip);
        assertThat(joined).isNotNull();
        assertThat(jdbc.queryForObject("SELECT pg_typeof(joined_at)::text FROM trip_members WHERE trip_id = ?",
                String.class, trip)).isEqualTo("timestamp with time zone");
    }
}
