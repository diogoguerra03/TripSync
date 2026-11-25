package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.SQLException;
import java.util.UUID;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;

/**
 * V7 (invitation user binding) on a throwaway schema (v7_scratch_ + 12 random hex digits): migrated to V6 with
 * email invitations in it, then V7 only. Later migrations get their own tests; this one stays pinned to "7".
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class InvitationUserBindingMigrationTest {

    private static final String INSERT = "INSERT INTO trip_invitations (id, trip_id, invitee_email, invitee_user_id, "
            + "invited_by, status, created_at, last_sent_at, expires_at, responded_at, accepted_by) "
            + "VALUES (?, ?, ?, ?, ?, ?, now(), now(), now() + interval '7 days', ?, ?)";

    /** Seeds data while the schema is still at V6: invitee_user_id does not exist yet. */
    private static void pendingEmailBeforeV7(ScratchSchema s, UUID trip, String email, UUID inviter)
            throws Exception {
        s.exec("INSERT INTO trip_invitations (id, trip_id, invitee_email, invited_by, status, created_at, "
                + "last_sent_at, expires_at) VALUES (?, ?, ?, ?, 'PENDING', now(), now(), "
                + "now() + interval '7 days')", UUID.randomUUID(), trip, email, inviter);
    }

    /** V7 schema only (names invitee_user_id). */
    private static void pending(ScratchSchema s, UUID trip, String email, UUID user, UUID inviter) throws Exception {
        s.exec(INSERT, UUID.randomUUID(), trip, email, user, inviter, "PENDING", null, null);
    }

    private static void declined(ScratchSchema s, UUID trip, UUID user, UUID inviter) throws Exception {
        s.exec("INSERT INTO trip_invitations (id, trip_id, invitee_user_id, invited_by, status, created_at, "
                + "last_sent_at, expires_at, responded_at) VALUES (?, ?, ?, ?, 'DECLINED', now(), now(), "
                + "now() + interval '7 days', now())", UUID.randomUUID(), trip, user, inviter);
    }

    private static void assertRejected(Throwable failure, String sqlState, String constraint) {
        assertThat(failure).isInstanceOf(SQLException.class);
        assertThat(((SQLException) failure).getSQLState()).isEqualTo(sqlState);
        assertThat(failure.getMessage()).contains(constraint);
    }

    @Test
    void v7MakesEmailOptionalAddsTheUserBindingAndKeepsExistingRows() throws Exception {
        try (ScratchSchema s = ScratchSchema.create("v7_scratch_")) {
            assertThat(s.flyway("6").migrate().migrationsExecuted).isEqualTo(6);
            UUID owner = UUID.randomUUID();
            UUID bea = UUID.randomUUID();
            UUID tripA = UUID.randomUUID();
            UUID tripB = UUID.randomUUID();
            s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'o@example.com', 'O')", owner);
            s.exec("INSERT INTO users (id, email, display_name) VALUES (?, 'b@example.com', 'B')", bea);
            java.sql.Connection c = s.connection();
            c.setAutoCommit(false);
            try {
                for (UUID trip : new UUID[] {tripA, tripB}) {
                    s.exec("INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                            + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-01-01', date '2027-01-02')", trip, owner);
                    s.exec("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'OWNER')", trip, owner);
                }
                c.commit();
            } catch (Throwable e) {
                c.rollback();
                throw e;
            } finally {
                c.setAutoCommit(true);
            }
            pendingEmailBeforeV7(s, tripA, "x@example.com", owner);
            var before = s.query("SELECT * FROM trip_invitations ORDER BY id");
            assertThat(before).hasSize(1);

            var result = s.flyway("7").migrate();

            assertThat(result.success).isTrue();
            assertThat(result.migrationsExecuted).isEqualTo(1);
            assertThat(s.query("SELECT version, success FROM flyway_schema_history ORDER BY installed_rank"))
                    .extracting(r -> r.get("version") + ":" + r.get("success"))
                    .containsExactly("1:true", "2:true", "3:true", "4:true", "5:true", "6:true", "7:true");
            assertThat(s.flyway("7").migrate().migrationsExecuted).isZero();

            // shape: email nullable, user id nullable UUID, no other column changed
            assertThat(s.query("SELECT column_name, is_nullable, data_type FROM information_schema.columns "
                    + "WHERE table_schema = '" + s.name() + "' AND table_name = 'trip_invitations' "
                    + "AND column_name IN ('invitee_email', 'invitee_user_id') ORDER BY column_name"))
                    .extracting(r -> r.get("column_name") + ":" + r.get("is_nullable") + ":" + r.get("data_type"))
                    .containsExactly("invitee_email:YES:character varying", "invitee_user_id:YES:uuid");

            // existing rows survive unchanged, still email-bound
            var after = s.query("SELECT * FROM trip_invitations ORDER BY id");
            assertThat(after).hasSize(1);
            assertThat(after.get(0).get("invitee_email")).isEqualTo("x@example.com");
            assertThat(after.get(0).get("invitee_user_id")).isNull();
            assertThat(after.get(0).get("id")).isEqualTo(before.get(0).get("id"));

            // email only and user only are accepted; the old INSERT shape (no user column) still works
            pending(s, tripB, "y@example.com", null, owner);
            pending(s, tripB, null, bea, owner);
            s.exec("INSERT INTO trip_invitations (trip_id, invitee_email, invited_by, expires_at) "
                    + "VALUES (?, 'old@example.com', ?, now() + interval '7 days')", tripA, owner);

            // exactly one identity
            assertRejected(catchThrowable(() -> pending(s, tripA, null, null, owner)), "23514",
                    "trip_invitations_one_invitee_check");
            assertRejected(catchThrowable(() -> pending(s, tripA, "z@example.com", bea, owner)), "23514",
                    "trip_invitations_one_invitee_check");
            // the user must exist
            assertRejected(catchThrowable(() -> pending(s, tripA, null, UUID.randomUUID(), owner)), "23503",
                    "trip_invitations_invitee_user_fk");
            // the email rules still apply to email rows
            assertRejected(catchThrowable(() -> pending(s, tripA, "NoCaps@Example.com", null, owner)), "23514",
                    "trip_invitations_email_lowercase_check");

            // one PENDING user-bound invitation per (trip, user); a terminal one does not block a new one
            assertRejected(catchThrowable(() -> pending(s, tripB, null, bea, owner)), "23505",
                    "trip_invitations_one_pending_user_idx");
            declined(s, tripA, bea, owner);
            declined(s, tripA, bea, owner);
            pending(s, tripA, null, bea, owner);
            pending(s, tripB, null, owner, owner); // another user in the same trip is fine

            // the email uniqueness is the V4 one, unchanged
            assertRejected(catchThrowable(() -> pending(s, tripB, "y@example.com", null, owner)), "23505",
                    "trip_invitations_one_pending_idx");

            assertThat(s.query("SELECT indexdef FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND indexname = 'trip_invitations_one_pending_user_idx'")).hasSize(1)
                    .allSatisfy(r -> assertThat((String) r.get("indexdef")).contains("UNIQUE", "(trip_id, invitee_user_id)",
                            "invitee_user_id IS NOT NULL", "'PENDING'"));
            assertThat(s.query("SELECT indexdef FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND indexname = 'trip_invitations_pending_invitee_user_idx'")).hasSize(1)
                    .allSatisfy(r -> assertThat((String) r.get("indexdef")).contains("(invitee_user_id, created_at DESC, id)",
                            "'PENDING'"));
            assertThat(s.query("SELECT indexname FROM pg_indexes WHERE schemaname = '" + s.name()
                    + "' AND indexname IN ('trip_invitations_one_pending_idx', 'trip_invitations_pending_invitee_idx')"))
                    .hasSize(2);
        }
    }
}
