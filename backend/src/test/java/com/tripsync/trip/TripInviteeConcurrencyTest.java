package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;

/**
 * The races of accepting/declining against real PostgreSQL (threads released together by a latch, see
 * {@link TripDbTestSupport#runTogether}; no sleeps decide an order). Every outcome must be a legal status (never a
 * 500) and the final database state must be one that some serial order could have produced.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripInviteeConcurrencyTest extends TripInviteeTestSupport {

    private static final int ROUNDS = 12;

    private record Outcome(int status, String code) {
    }

    private static Outcome outcome(MvcResult r) throws Exception {
        String body = r.getResponse().getContentAsString();
        String code = null;
        if (!body.isEmpty() && r.getResponse().getContentType() != null && r.getResponse().getContentType().contains("json")) {
            JsonNode node = JSON.readTree(body);
            code = node.has("code") ? node.get("code").asString() : null;
        }
        return new Outcome(r.getResponse().getStatus(), code);
    }

    private Callable<Outcome> acceptTask(UUID user, UUID invitation) {
        return () -> outcome(accept(user, invitation).andReturn());
    }

    private Callable<Outcome> declineTask(UUID user, UUID invitation) {
        return () -> outcome(decline(user, invitation).andReturn());
    }

    private static long count(List<Outcome> outcomes, int status, String code) {
        return outcomes.stream().filter(o -> o.status() == status && (code == null || code.equals(o.code()))).count();
    }

    @Test
    void concurrentAcceptsOfTheSameInvitationBySameUserAllSucceedWithOneMemberRow() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        String email = uniqueEmail();
        UUID id = seedPending(trip, owner, email);
        UUID me = invitee(email);
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            tasks.add(acceptTask(me, id));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 200, null)).isEqualTo(8);
        assertThat(memberRows(trip)).isEqualTo(2);
        assertThat(invitationRows(trip, "ACCEPTED")).isEqualTo(1);
        assertThat(roleIn(trip, me)).isEqualTo("MEMBER");
    }

    @Test
    void concurrentAcceptsOfDistinctInvitationsAtFortyNineMembersAdmitExactlyOne() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        fillTripTo(trip, TripOwnership.MEMBER_LIMIT - 1);
        List<Callable<Outcome>> tasks = new ArrayList<>();
        List<UUID> invitees = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            String email = uniqueEmail();
            UUID id = seedPending(trip, owner, email);
            UUID user = invitee(email);
            invitees.add(user);
            tasks.add(acceptTask(user, id));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 200, null)).isEqualTo(1);
        assertThat(count(outcomes, 409, "trip_full")).isEqualTo(9);
        assertThat(memberRows(trip)).isEqualTo(TripOwnership.MEMBER_LIMIT);
        assertThat(invitationRows(trip, "ACCEPTED")).isEqualTo(1);
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(9);
        assertThat(invitees.stream().filter(u -> isMember(trip, u)).count()).isEqualTo(1);
    }

    @Test
    void manyConcurrentAcceptsBelowTheCapAllSucceed() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            String email = uniqueEmail();
            tasks.add(acceptTask(invitee(email), seedPending(trip, owner, email)));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 200, null)).isEqualTo(20);
        assertThat(memberRows(trip)).isEqualTo(21);
        assertThat(invitationRows(trip, "ACCEPTED")).isEqualTo(20);
    }

    @Test
    void acceptRacingWithRevokeHasExactlyOneWinnerEveryRound() throws Exception {
        UUID owner = insertUser();
        int acceptWon = 0;
        for (int round = 0; round < ROUNDS; round++) {
            UUID trip = sqlTrip(owner, "2027-01-01");
            String email = uniqueEmail();
            UUID id = seedPending(trip, owner, email);
            UUID me = invitee(email);

            List<Outcome> results = runTogether(List.of(acceptTask(me, id),
                    () -> outcome(revokeInvitation(owner, trip, id).andReturn())));

            Outcome accept = results.get(0);
            Outcome revoke = results.get(1);
            if (accept.status() == 200) {
                acceptWon++;
                assertThat(revoke).isEqualTo(new Outcome(409, "invitation_not_pending"));
                assertThat(storedStatus(id)).isEqualTo("ACCEPTED");
                assertThat(isMember(trip, me)).isTrue();
            } else {
                assertThat(accept).isEqualTo(new Outcome(410, "invitation_revoked"));
                assertThat(revoke.status()).isEqualTo(204);
                assertThat(storedStatus(id)).isEqualTo("REVOKED");
                assertThat(isMember(trip, me)).isFalse();
            }
        }
        assertThat(acceptWon).isBetween(0, ROUNDS);
    }

    @Test
    void acceptRacingWithDeclineHasExactlyOneWinnerEveryRound() throws Exception {
        UUID owner = insertUser();
        for (int round = 0; round < ROUNDS; round++) {
            UUID trip = sqlTrip(owner, "2027-01-01");
            String email = uniqueEmail();
            UUID id = seedPending(trip, owner, email);
            UUID me = invitee(email);

            List<Outcome> results = runTogether(List.of(acceptTask(me, id), declineTask(me, id)));

            if (results.get(0).status() == 200) {
                assertThat(results.get(1)).isEqualTo(new Outcome(410, "invitation_already_used"));
                assertThat(storedStatus(id)).isEqualTo("ACCEPTED");
                assertThat(isMember(trip, me)).isTrue();
            } else {
                assertThat(results.get(0)).isEqualTo(new Outcome(410, "invitation_declined"));
                assertThat(results.get(1).status()).isEqualTo(204);
                assertThat(storedStatus(id)).isEqualTo("DECLINED");
                assertThat(isMember(trip, me)).isFalse();
            }
            assertThat(memberRows(trip)).isEqualTo(isMember(trip, me) ? 2 : 1);
        }
    }

    @Test
    void acceptRacingWithTheDeletionOfTheTripIsNeverA500AndLeavesNoOrphans() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            UUID owner = newUser();
            UUID trip = createdTrip(owner);
            String email = uniqueEmail();
            UUID id = inviteVia(owner, trip, email);
            UUID me = invitee(email);

            List<Outcome> results = runTogether(List.of(acceptTask(me, id),
                    () -> outcome(deleteTrip(owner, trip).andReturn())));

            assertThat(results.get(1).status()).isEqualTo(204);
            assertThat(results.get(0).status()).isIn(200, 404);
            if (results.get(0).status() == 404) {
                assertThat(results.get(0).code()).isNull(); // the generic "Invitation not found."
            }
            assertThat(tripExists(trip)).isZero();
            assertThat(memberRows(trip)).isZero();
            assertThat(invitationRows(trip)).isZero();
            assertThat(isMember(trip, me)).isFalse();
        }
    }

    @Test
    void acceptRacingWithALeaveInAFullTripEndsInALegalSerialState() throws Exception {
        UUID owner = insertUser();
        for (int round = 0; round < ROUNDS / 2; round++) { // each round creates 49 users
            UUID trip = sqlTrip(owner, "2027-01-01");
            fillTripTo(trip, TripOwnership.MEMBER_LIMIT);
            UUID leaver = jdbc.queryForObject("SELECT user_id FROM trip_members WHERE trip_id = ? AND role = 'MEMBER' LIMIT 1",
                    UUID.class, trip);
            String email = uniqueEmail();
            UUID id = seedPending(trip, owner, email);
            UUID me = invitee(email);

            List<Outcome> results = runTogether(List.of(acceptTask(me, id), () -> outcome(leave(leaver, trip).andReturn())));

            assertThat(results.get(1).status()).isEqualTo(204);
            if (results.get(0).status() == 200) {
                assertThat(memberRows(trip)).isEqualTo(TripOwnership.MEMBER_LIMIT);
                assertThat(isMember(trip, me)).isTrue();
            } else {
                assertThat(results.get(0)).isEqualTo(new Outcome(409, "trip_full"));
                assertThat(memberRows(trip)).isEqualTo(TripOwnership.MEMBER_LIMIT - 1);
                assertThat(storedStatus(id)).isEqualTo("PENDING");
            }
            assertThat(memberRows(trip)).isLessThanOrEqualTo(TripOwnership.MEMBER_LIMIT);
        }
    }

    @Test
    void acceptRacingWithRemovalOfOtherMembersAlwaysSucceeds() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        List<UUID> others = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            others.add(newMemberOf(trip));
        }
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);
        List<Callable<Outcome>> tasks = new ArrayList<>();
        tasks.add(acceptTask(me, id));
        for (UUID other : others) {
            tasks.add(() -> outcome(removeMember(owner, trip, other).andReturn()));
        }

        List<Outcome> results = runTogether(tasks);

        assertThat(results).allSatisfy(o -> assertThat(o.status()).isIn(200, 204));
        assertThat(memberRows(trip)).isEqualTo(2);
        assertThat(isMember(trip, me)).isTrue();
    }

    @Test
    void acceptRacingWithTheRemovalOfTheSameUserNeverRecreatesTheMembership() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int round = 0; round < ROUNDS; round++) {
            String email = uniqueEmail();
            UUID id = inviteVia(owner, trip, email);
            UUID me = invitee(email);
            accept(me, id).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

            List<Outcome> results = runTogether(List.of(acceptTask(me, id),
                    () -> outcome(removeMember(owner, trip, me).andReturn())));

            assertThat(results.get(1).status()).isEqualTo(204);
            assertThat(results.get(0).status()).isIn(200, 410);
            if (results.get(0).status() == 410) {
                assertThat(results.get(0).code()).isEqualTo("invitation_already_used");
            }
            assertThat(isMember(trip, me)).isFalse(); // the removal is always the last word
            assertThat(memberRows(trip)).isEqualTo(1);
        }
    }

    @Test
    void concurrentDeclinesOfOneInvitationAllSucceedAndStoreDeclinedOnce() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        String email = uniqueEmail();
        UUID id = seedPending(trip, owner, email);
        UUID me = invitee(email);
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            tasks.add(declineTask(me, id));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 204, null)).isEqualTo(8);
        assertThat(storedStatus(id)).isEqualTo("DECLINED");
        assertThat(memberRows(trip)).isEqualTo(1);
    }
}
