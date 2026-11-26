package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.invitation.InvitationNotifier;
import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.ResultActions;

/** Phase 4.3F against real PostgreSQL: the OWNER hands the trip to a MEMBER; there is always exactly one OWNER. */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripOwnershipTransferApiTest extends TripInviteeTestSupport {

    private static final int ROUNDS = 15;

    @MockitoBean
    InvitationNotifier notifier;

    /** A trip with its owner "a" and two plain members "b" and "c". */
    private record Trio(UUID a, UUID b, UUID c, UUID id) {
    }

    private Trio trio() {
        UUID a = insertUser("Ana");
        UUID trip = sqlTrip(a, "2027-05-01");
        UUID b = newMemberOf(trip);
        UUID c = newMemberOf(trip);
        return new Trio(a, b, c, trip);
    }

    private ResultActions transfer(UUID caller, Object tripId, Object target) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + tripId + "/ownership").with(token(caller))
                .contentType(MediaType.APPLICATION_JSON).content("{\"userId\":\"" + target + "\"}"));
    }

    /** Exactly one OWNER row, it is {@code owner}, and trips.owner_id says the same. */
    private void assertOnlyOwner(UUID trip, UUID owner) {
        assertThat(jdbc.queryForList("SELECT CAST(user_id AS varchar) FROM trip_members WHERE trip_id = ? AND role = 'OWNER'",
                String.class, trip)).containsExactly(owner.toString());
        assertThat(row(trip).get("owner_id")).isEqualTo(owner);
    }

    private List<Map<String, Object>> memberships(UUID trip) {
        return jdbc.queryForList("SELECT user_id, role, joined_at FROM trip_members WHERE trip_id = ? ORDER BY user_id", trip);
    }

    private int departures(UUID trip) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_departures WHERE trip_id = ?", Integer.class, trip);
    }

    private List<Map<String, Object>> invitations(UUID trip) {
        return jdbc.queryForList("SELECT * FROM trip_invitations WHERE trip_id = ? ORDER BY id", trip);
    }

    // ---- the swap

    @Test
    void transferSwapsExactlyTheTwoRolesAndNothingElse() throws Exception {
        Trio t = trio();
        var rowsBefore = memberships(t.id());
        var tripBefore = row(t.id());

        transfer(t.a(), t.id(), t.b()).andExpect(status().isNoContent()).andExpect(content().string(""));

        assertOnlyOwner(t.id(), t.b());
        assertThat(roleIn(t.id(), t.a())).isEqualTo("MEMBER");
        assertThat(roleIn(t.id(), t.c())).isEqualTo("MEMBER");
        assertThat(memberRows(t.id())).isEqualTo(3);
        var rowsAfter = memberships(t.id());
        for (int i = 0; i < rowsBefore.size(); i++) {
            assertThat(rowsAfter.get(i).get("user_id")).isEqualTo(rowsBefore.get(i).get("user_id"));
            assertThat(rowsAfter.get(i).get("joined_at")).isEqualTo(rowsBefore.get(i).get("joined_at"));
        }
        var tripAfter = row(t.id());
        assertThat(tripAfter.get("updated_at")).isNotEqualTo(tripBefore.get("updated_at"));
        for (String column : List.of("name", "destination_city", "start_date", "end_date", "created_at")) {
            assertThat(tripAfter.get(column)).isEqualTo(tripBefore.get(column));
        }
        getTrip(t.b(), t.id()).andExpect(jsonPath("$.role").value("OWNER"))
                .andExpect(jsonPath("$.ownerId").value(t.b().toString())).andExpect(jsonPath("$.memberCount").value(3));
        getTrip(t.a(), t.id()).andExpect(jsonPath("$.role").value("MEMBER"));
        listMembers(t.a(), t.id()).andExpect(jsonPath("$.items[0].userId").value(t.b().toString()))
                .andExpect(jsonPath("$.items[0].role").value("OWNER"));
    }

    @Test
    void transferLeavesInvitationsAndDeparturesAloneAndNotifiesNobody() throws Exception {
        Trio t = trio();
        seedPending(t.id(), t.a(), uniqueEmail());
        seedUserInvitation(t.id(), t.a(), insertUser(), "PENDING", 60);
        seedInvitation(t.id(), t.a(), uniqueEmail(), "DECLINED", 300);
        var before = invitations(t.id());
        int sends = sendRows(t.id());
        reset(notifier);

        transfer(t.a(), t.id(), t.b()).andExpect(status().isNoContent());

        assertThat(invitations(t.id())).isEqualTo(before);
        assertThat(sendRows(t.id())).isEqualTo(sends);
        assertThat(departures(t.id())).isZero();
        verifyNoInteractions(notifier);
    }

    // ---- refusals

    @Test
    void onlyTheOwnerMayTransferAndOnlyToAnotherCurrentMember() throws Exception {
        Trio t = trio();
        UUID outsider = insertUser();
        UUID elsewhere = sqlTrip(outsider, "2027-06-01");
        var before = memberships(t.id());

        transfer(t.b(), t.id(), t.c()).andExpect(status().isForbidden());
        transfer(t.b(), t.id(), t.b()).andExpect(status().isForbidden());
        transfer(t.b(), t.id(), outsider).andExpect(status().isForbidden());

        // A non-member learns nothing: same body as for a trip that does not exist, whoever the target is.
        String missing = bodyOf(transfer(outsider, UUID.randomUUID(), t.b()).andExpect(status().isNotFound()));
        for (UUID target : new UUID[] {t.a(), t.b(), outsider, UUID.randomUUID()}) {
            assertThat(bodyOf(transfer(outsider, t.id(), target).andExpect(status().isNotFound()))).isEqualTo(missing);
        }

        // A real account outside the trip and an id nobody has are indistinguishable.
        String existing = bodyOf(transfer(t.a(), t.id(), outsider).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("member_not_found")));
        assertThat(bodyOf(transfer(t.a(), t.id(), UUID.randomUUID()).andExpect(status().isNotFound()))).isEqualTo(existing);

        transfer(t.a(), t.id(), t.a()).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("target_already_owner"));

        mockMvc.perform(post("/api/v1/trips/" + t.id() + "/ownership").contentType(MediaType.APPLICATION_JSON)
                .content("{\"userId\":\"" + t.b() + "\"}")).andExpect(status().isUnauthorized());

        assertThat(memberships(t.id())).isEqualTo(before);
        assertOnlyOwner(t.id(), t.a());
        assertOnlyOwner(elsewhere, outsider);
    }

    @Test
    void aRemovedOrDepartedMemberCannotBecomeOwner() throws Exception {
        Trio t = trio();
        removeMember(t.a(), t.id(), t.b()).andExpect(status().isNoContent());
        leave(t.c(), t.id()).andExpect(status().isNoContent());

        for (UUID gone : new UUID[] {t.b(), t.c()}) {
            transfer(t.a(), t.id(), gone).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("member_not_found"));
        }
        assertOnlyOwner(t.id(), t.a());
        assertThat(memberRows(t.id())).isEqualTo(1);
    }

    // ---- who may do what afterwards

    @Test
    void theNewOwnerHasEveryOwnerRightAndTheFormerOwnerNone() throws Exception {
        Trio t = trio();
        UUID pending = seedPending(t.id(), t.a(), uniqueEmail());
        backdateLastSend(pending, 3600);

        transfer(t.a(), t.id(), t.b()).andExpect(status().isNoContent());

        patchTrip(t.a(), t.id(), "{\"name\":\"mine\"}").andExpect(status().isForbidden());
        inviteEmail(t.a(), t.id(), uniqueEmail()).andExpect(status().isForbidden());
        listInvitations(t.a(), t.id(), "").andExpect(status().isForbidden());
        resendInvitation(t.a(), t.id(), pending).andExpect(status().isForbidden());
        revokeInvitation(t.a(), t.id(), pending).andExpect(status().isForbidden());
        removeMember(t.a(), t.id(), t.c()).andExpect(status().isForbidden());
        transfer(t.a(), t.id(), t.c()).andExpect(status().isForbidden());
        deleteTrip(t.a(), t.id()).andExpect(status().isForbidden());
        getTrip(t.a(), t.id()).andExpect(status().isOk()); // still an ordinary member
        listMembers(t.a(), t.id()).andExpect(status().isOk());

        patchTrip(t.b(), t.id(), "{\"name\":\"ours\"}").andExpect(status().isOk());
        listInvitations(t.b(), t.id(), "").andExpect(status().isOk());
        inviteEmail(t.b(), t.id(), uniqueEmail()).andExpect(status().isCreated());
        resendInvitation(t.b(), t.id(), pending).andExpect(status().isOk());
        revokeInvitation(t.b(), t.id(), pending).andExpect(status().isNoContent());
        removeMember(t.b(), t.id(), t.c()).andExpect(status().isNoContent());
        leave(t.b(), t.id()).andExpect(status().isConflict()); // an owner cannot leave
        transfer(t.b(), t.id(), t.a()).andExpect(status().isNoContent()); // and can hand it back
        assertOnlyOwner(t.id(), t.a());
        transfer(t.a(), t.id(), t.b()).andExpect(status().isNoContent());
        deleteTrip(t.b(), t.id()).andExpect(status().isNoContent());
        assertThat(tripExists(t.id())).isZero();
    }

    @Test
    void theFormerOwnerCanThenLeaveLikeAnyMember() throws Exception {
        Trio t = trio();
        leave(t.a(), t.id()).andExpect(status().isConflict());
        transfer(t.a(), t.id(), t.b()).andExpect(status().isNoContent());
        assertThat(isMember(t.id(), t.a())).isTrue(); // transferring removes nobody

        leave(t.a(), t.id()).andExpect(status().isNoContent());

        assertThat(isMember(t.id(), t.a())).isFalse();
        assertThat(departures(t.id())).isEqualTo(1);
        assertOnlyOwner(t.id(), t.b());
    }

    // ---- atomicity and the database invariant

    @Test
    void aFailureOnTheLastStatementRollsBothRoleChangesBack() throws Exception {
        Trio t = trio();
        var before = memberships(t.id());
        String name = "t43f_" + UUID.randomUUID().toString().replace("-", "");
        jdbc.execute("CREATE FUNCTION " + name + "() RETURNS trigger LANGUAGE plpgsql AS "
                + "'BEGIN RAISE EXCEPTION ''forced''; END'");
        jdbc.execute("CREATE TRIGGER " + name + " BEFORE UPDATE ON trips FOR EACH ROW WHEN (OLD.id = '" + t.id()
                + "') EXECUTE FUNCTION " + name + "()");
        try {
            transfer(t.a(), t.id(), t.b()).andExpect(status().isInternalServerError());
        } finally {
            jdbc.execute("DROP TRIGGER " + name + " ON trips");
            jdbc.execute("DROP FUNCTION " + name + "()");
        }

        assertThat(memberships(t.id())).isEqualTo(before);
        assertOnlyOwner(t.id(), t.a());
    }

    @Test
    void theDatabaseRefusesASecondOwnerAndACommitWithoutOne() throws Exception {
        Trio t = trio();

        assertThatThrownBy(() -> jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?",
                t.id(), t.b()))
                .satisfies(e -> {
                    assertThat(sqlState(e)).isEqualTo("23505");
                    assertThat(messages(e)).contains("trip_members_one_owner_idx");
                });
        assertThatThrownBy(() -> jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND user_id = ?",
                t.id(), t.a()))
                .satisfies(e -> {
                    assertThat(sqlState(e)).isEqualTo("23503");
                    assertThat(messages(e)).contains("trips_owner_member_fk");
                });
        assertOnlyOwner(t.id(), t.a());
    }

    // ---- requests that wait behind another transaction on the trip lock

    /** Runs {@code step} under the trip lock, then sends {@code request} while it is still uncommitted. */
    private int sendWhileHolding(UUID trip, Runnable step, Callable<Integer> request) throws Exception {
        var done = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var holderPid = new java.util.concurrent.atomic.AtomicInteger();
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> holder = pool.submit(() -> tx.executeWithoutResult(s -> {
                holderPid.set(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                step.run();
                done.countDown();
                uncheck(() -> release.await(30, TimeUnit.SECONDS));
            }));
            assertThat(done.await(30, TimeUnit.SECONDS)).isTrue();
            Future<Integer> answer = pool.submit(request);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            // Blocked by THIS holder, not merely some backend waiting for something.
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock' AND ? = ANY(pg_blocking_pids(pid))", Integer.class,
                    holderPid.get()) == 0) {
                assertThat(answer.isDone()).as("the request did not wait for the lock").isFalse();
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }

            release.countDown();

            holder.get(30, TimeUnit.SECONDS);
            return answer.get(30, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    private Runnable swapOwner(UUID trip, UUID from, UUID to) {
        return () -> {
            jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND user_id = ?", trip, from);
            jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?", trip, to);
            jdbc.update("UPDATE trips SET owner_id = ? WHERE id = ?", to, trip);
        };
    }

    @Test
    void everyOwnerOperationWaitingOnATransferIsRefusedToTheFormerOwner() throws Exception {
        Trio t = trio();
        UUID pending = seedPending(t.id(), t.a(), uniqueEmail());
        backdateLastSend(pending, 3600);
        Map<String, Callable<Integer>> operations = Map.of(
                "delete", () -> statusOf(deleteTrip(t.a(), t.id())),
                "patch", () -> statusOf(patchTrip(t.a(), t.id(), "{\"name\":\"late\"}")),
                "invite", () -> statusOf(inviteEmail(t.a(), t.id(), uniqueEmail())),
                "resend", () -> statusOf(resendInvitation(t.a(), t.id(), pending)),
                "revoke", () -> statusOf(revokeInvitation(t.a(), t.id(), pending)),
                "remove", () -> statusOf(removeMember(t.a(), t.id(), t.c())),
                "transfer", () -> statusOf(transfer(t.a(), t.id(), t.c())));
        for (var operation : operations.entrySet()) {
            int answer = sendWhileHolding(t.id(), swapOwner(t.id(), t.a(), t.b()), operation.getValue());

            assertThat(answer).as(operation.getKey()).isEqualTo(403);
            assertOnlyOwner(t.id(), t.b());
            assertThat(memberRows(t.id())).as(operation.getKey()).isEqualTo(3);
            assertThat(invitationRows(t.id())).as(operation.getKey()).isEqualTo(1);
            assertThat(storedStatus(pending)).as(operation.getKey()).isEqualTo("PENDING");
            transfer(t.b(), t.id(), t.a()).andExpect(status().isNoContent());
        }
    }

    @Test
    void aTransferWaitingOnADepartureOrADeletionSeesIt() throws Exception {
        Trio t = trio();
        assertThat(sendWhileHolding(t.id(),
                () -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", t.id(), t.b()),
                () -> statusOf(transfer(t.a(), t.id(), t.b())))).isEqualTo(404);
        assertOnlyOwner(t.id(), t.a());

        assertThat(sendWhileHolding(t.id(), () -> jdbc.update("DELETE FROM trips WHERE id = ?", t.id()),
                () -> statusOf(transfer(t.a(), t.id(), t.c())))).isEqualTo(404);
        assertThat(tripExists(t.id())).isZero();
        assertThat(memberRows(t.id())).isZero();
    }

    @Test
    void theTargetsLeaveOrRemovalWaitingOnATransferFindsAnOwnerAndChangesNothing() throws Exception {
        Trio t = trio();
        assertThat(sendWhileHolding(t.id(), swapOwner(t.id(), t.a(), t.b()), () -> statusOf(leave(t.b(), t.id()))))
                .isEqualTo(409);
        assertOnlyOwner(t.id(), t.b());

        assertThat(sendWhileHolding(t.id(), swapOwner(t.id(), t.b(), t.c()),
                () -> statusOf(removeMember(t.b(), t.id(), t.c())))).isEqualTo(403);
        assertOnlyOwner(t.id(), t.c());
        assertThat(memberRows(t.id())).isEqualTo(3);
        assertThat(departures(t.id())).isZero();
    }

    @Test
    void theFormerOwnersPendingInvitationStillWorksAfterTheyHaveLeft() throws Exception {
        Trio t = trio();
        String address = uniqueEmail();
        UUID newcomer = invitee(address);
        UUID invitation = inviteVia(t.a(), t.id(), address);
        transfer(t.a(), t.id(), t.b()).andExpect(status().isNoContent());
        leave(t.a(), t.id()).andExpect(status().isNoContent());

        accept(newcomer, invitation).andExpect(status().isOk());

        assertThat(roleIn(t.id(), newcomer)).isEqualTo("MEMBER");
        assertOnlyOwner(t.id(), t.b());
    }

    // ---- races

    @Test
    void concurrentTransfersToDifferentMembersHaveExactlyOneWinner() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            Trio t = trio();

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(transfer(t.a(), t.id(), t.b())),
                    () -> statusOf(transfer(t.a(), t.id(), t.c()))));

            assertThat(statuses).containsExactlyInAnyOrder(204, 403);
            assertOnlyOwner(t.id(), statuses.get(0) == 204 ? t.b() : t.c());
            assertThat(roleIn(t.id(), t.a())).isEqualTo("MEMBER");
            assertThat(memberRows(t.id())).isEqualTo(3);
        }
    }

    @Test
    void manyRepeatedTransfersAtOnceStillYieldOneWinner() throws Exception {
        Trio t = trio();
        List<Callable<Integer>> tasks = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            UUID target = i % 2 == 0 ? t.b() : t.c();
            tasks.add(() -> statusOf(transfer(t.a(), t.id(), target)));
        }

        List<Integer> statuses = runTogether(tasks);

        assertThat(statuses).filteredOn(s -> s == 204).hasSize(1);
        assertThat(statuses).filteredOn(s -> s == 403).hasSize(5);
        assertThat(memberships(t.id())).filteredOn(m -> "OWNER".equals(m.get("role"))).hasSize(1);
    }

    @Test
    void transferRacingTheTargetsRemovalIsOneOrTheOther() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            Trio t = trio();

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(transfer(t.a(), t.id(), t.b())),
                    () -> statusOf(removeMember(t.a(), t.id(), t.b()))));

            if (statuses.get(0) == 204) {
                assertThat(statuses.get(1)).isEqualTo(403); // a is no longer the owner
                assertOnlyOwner(t.id(), t.b());
                assertThat(departures(t.id())).isZero();
            } else {
                assertThat(statuses).containsExactly(404, 204);
                assertOnlyOwner(t.id(), t.a());
                assertThat(isMember(t.id(), t.b())).isFalse();
            }
        }
    }

    @Test
    void transferRacingTheTargetLeavingIsOneOrTheOther() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            Trio t = trio();

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(transfer(t.a(), t.id(), t.b())),
                    () -> statusOf(leave(t.b(), t.id()))));

            if (statuses.get(0) == 204) {
                assertThat(statuses.get(1)).isEqualTo(409); // b is the owner now
                assertOnlyOwner(t.id(), t.b());
                assertThat(departures(t.id())).isZero();
            } else {
                assertThat(statuses).containsExactly(404, 204);
                assertOnlyOwner(t.id(), t.a());
                assertThat(isMember(t.id(), t.b())).isFalse();
            }
        }
    }

    @Test
    void transferRacingTheOldOwnerLeavingNeverLeavesTheTripWithoutAnOwner() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            Trio t = trio();

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(transfer(t.a(), t.id(), t.b())),
                    () -> statusOf(leave(t.a(), t.id()))));

            assertThat(statuses.get(0)).isEqualTo(204);
            assertThat(statuses.get(1)).isIn(204, 409); // after the transfer, or while still the owner
            assertThat(isMember(t.id(), t.a())).isEqualTo(statuses.get(1) == 409);
            assertOnlyOwner(t.id(), t.b());
        }
    }

    @Test
    void transferRacingATripDeletionIsOneOrTheOther() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            Trio t = trio();

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(transfer(t.a(), t.id(), t.b())),
                    () -> statusOf(deleteTrip(t.a(), t.id()))));

            if (statuses.get(0) == 204) {
                assertThat(statuses.get(1)).isEqualTo(403);
                assertOnlyOwner(t.id(), t.b());
            } else {
                assertThat(statuses).containsExactly(404, 204);
                assertThat(tripExists(t.id())).isZero();
            }
        }
    }

    @Test
    void transferRacingAnAcceptKeepsOneOwnerAndAddsTheNewMember() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            Trio t = trio();
            String address = uniqueEmail();
            UUID newcomer = invitee(address);
            UUID invitation = seedPending(t.id(), t.a(), address);

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(transfer(t.a(), t.id(), t.b())),
                    () -> statusOf(accept(newcomer, invitation))));

            assertThat(statuses).containsExactly(204, 200);
            assertOnlyOwner(t.id(), t.b());
            assertThat(roleIn(t.id(), newcomer)).isEqualTo("MEMBER");
        }
    }
}
