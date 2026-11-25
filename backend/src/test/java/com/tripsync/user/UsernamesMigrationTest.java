package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;

/**
 * V6 applied on top of V5 data: a throwaway schema (v6_scratch_ + 12 random hex digits, created and dropped by
 * this test inside the guarded test database, see {@link TestDatabase}) is migrated to V5 with Flyway, seeded
 * with users (including look-alike emails), a trip with members and an invitation, then migrated to V6. Shows
 * that existing rows are untouched, every existing user has no username, and the Flyway history is 1..6.
 * Migrates from the classpath files only (no shared schema, so independent of its local Flyway history).
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class UsernamesMigrationTest {

    private static final String USER_COLUMNS = "id, email, display_name, created_at, updated_at";

    @Test
    void v6AddsNullableUsernameColumnsAndLeavesExistingDataUntouched() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v6_scratch_")) {
            assertThat(s.flyway("5").migrate().migrationsExecuted).isEqualTo(5);
            assertThat(s.query("SELECT column_name FROM information_schema.columns WHERE table_schema = '" + s.name()
                    + "' AND table_name = 'users' AND column_name LIKE 'username%'")).isEmpty();

            UUID owner = UUID.randomUUID();
            UUID member = UUID.randomUUID();
            UUID lookalike = UUID.randomUUID();
            UUID same = UUID.randomUUID();
            s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'Bob@example.com', 'Bob')", owner);
            s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'bob@example.com', 'bob')", member);
            s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'bоb@example.com', 'Cyrillic o')", lookalike);
            s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'bob@example.com', 'bob')", same);
            UUID trip = UUID.randomUUID();
            // trips_owner_member_fk is DEFERRABLE INITIALLY DEFERRED: the trip and its OWNER row must commit together
            java.sql.Connection c = s.connection();
            c.setAutoCommit(false);
            try {
                s.exec("INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                        + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-01-01', date '2027-01-02')", trip, owner);
                s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'OWNER')", trip, owner);
                s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
                c.commit();
            } catch (Throwable e) {
                c.rollback();
                throw e;
            } finally {
                c.setAutoCommit(true);
            }
            UUID invitation = UUID.randomUUID();
            s.exec("INSERT INTO trip_invitations (id, trip_id, invitee_email, invited_by, status, created_at, "
                    + "last_sent_at, expires_at) VALUES (?, ?, 'x@example.com', ?, 'PENDING', now(), now(), "
                    + "now() + interval '7 days')", invitation, trip, owner);

            var users = s.query("SELECT " + USER_COLUMNS + " FROM users ORDER BY id");
            var trips = s.query("SELECT * FROM trips ORDER BY id");
            var members = s.query("SELECT * FROM trip_members ORDER BY user_id");
            var invitations = s.query("SELECT * FROM trip_invitations ORDER BY id");
            var sends = s.query("SELECT * FROM trip_invitation_sends ORDER BY id");
            assertThat(users).hasSize(4);

            var result = s.flyway(null).migrate();

            assertThat(result.success).isTrue();
            assertThat(result.migrationsExecuted).isEqualTo(1);
            assertThat(s.query("SELECT version, success FROM flyway_schema_history ORDER BY installed_rank"))
                    .extracting(r -> r.get("version") + ":" + r.get("success"))
                    .containsExactly("1:true", "2:true", "3:true", "4:true", "5:true", "6:true");
            assertThat(s.flyway(null).migrate().migrationsExecuted).isZero();

            // existing data untouched
            assertThat(s.query("SELECT " + USER_COLUMNS + " FROM users ORDER BY id")).isEqualTo(users);
            assertThat(s.query("SELECT * FROM trips ORDER BY id")).isEqualTo(trips);
            assertThat(s.query("SELECT * FROM trip_members ORDER BY user_id")).isEqualTo(members);
            assertThat(s.query("SELECT * FROM trip_invitations ORDER BY id")).isEqualTo(invitations);
            assertThat(s.query("SELECT * FROM trip_invitation_sends ORDER BY id")).isEqualTo(sends);

            // no backfill: every existing user has neither username nor change time
            List<Map<String, Object>> after = s.query("SELECT username, username_changed_at FROM users");
            assertThat(after).hasSize(4).allSatisfy(r -> assertThat(r)
                    .containsEntry("username", null).containsEntry("username_changed_at", null));
            assertThat(s.count("users WHERE username IS NULL")).isEqualTo(4);

            // a pre-V6 style insert still works, and so does claiming a name afterwards
            UUID legacy = UUID.randomUUID();
            s.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Old code')", legacy, legacy + "@example.com");
            s.exec("UPDATE users SET username = 'bob', username_changed_at = now() WHERE id = ?", owner);
            assertThat(s.count("users WHERE username IS NULL")).isEqualTo(4);
            assertThat(s.count("users WHERE username = 'bob'")).isEqualTo(1);
        }
    }
}
