package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.ResultActions;

/**
 * Phase 4.3E against real PostgreSQL: leaving and removal take access away, and no invitation that existed at
 * that moment brings the account back. users.email of every invitee here is deliberately unrelated to the
 * addresses used, so nothing can be matched through it.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripMembershipLifecycleApiTest extends TripInviteeTestSupport {

    /** An account with a verified email. */
    private record Person(UUID id, String email) {
    }

    private Person person() {
        Person p = new Person(insertUser("Bea"), uniqueEmail());
        emails.verified(p.id(), p.email());
        return p;
    }

    /** A trip with an owner and {@code p} as a plain member. */
    private record Trip(UUID owner, UUID id) {
    }

    private Trip tripWith(Person p) {
        UUID owner = insertUser("Ola");
        UUID trip = sqlTrip(owner, "2027-05-01");
        addMember(trip, p.id());
        return new Trip(owner, trip);
    }

    private ResultActions depart(boolean leaves, Trip trip, Person p) throws Exception {
        return leaves ? leave(p.id(), trip.id()) : removeMember(trip.owner(), trip.id(), p.id());
    }

    private Map<String, Object> invitation(UUID id) {
        return jdbc.queryForMap("SELECT * FROM trip_invitations WHERE id = ?", id);
    }

    private int departures(UUID trip) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_departures WHERE trip_id = ?", Integer.class, trip);
    }

    @Test
    void leavingOrRemovalTakesAccessAwayForThatMemberOnly() throws Exception {
        for (boolean leaves : new boolean[] {true, false}) {
            Person bea = person();
            Trip trip = tripWith(bea);
            UUID other = newMemberOf(trip.id());

            depart(leaves, trip, bea).andExpect(status().isNoContent());

            assertThat(isMember(trip.id(), bea.id())).isFalse();
            assertThat(isMember(trip.id(), other)).isTrue();
            assertThat(isMember(trip.id(), trip.owner())).isTrue();
            assertThat(memberRows(trip.id())).isEqualTo(2);
            getTrip(bea.id(), trip.id()).andExpect(status().isNotFound());
            listMembers(bea.id(), trip.id()).andExpect(status().isNotFound());
            depart(leaves, trip, bea).andExpect(status().isNotFound());
        }
    }

    @Test
    void theRulesOfWhoMayRemoveOrLeaveWriteNothingWhenRefused() throws Exception {
        Person bea = person();
        Trip trip = tripWith(bea);
        UUID other = newMemberOf(trip.id());
        UUID stranger = insertUser();
        UUID pending = seedUserInvitation(trip.id(), trip.owner(), other, "PENDING", 60);

        removeMember(bea.id(), trip.id(), other).andExpect(status().isForbidden());
        removeMember(stranger, trip.id(), other).andExpect(status().isNotFound());
        removeMember(trip.owner(), trip.id(), trip.owner()).andExpect(status().isConflict());
        removeMember(trip.owner(), trip.id(), stranger).andExpect(status().isNotFound());
        leave(trip.owner(), trip.id()).andExpect(status().isConflict());
        leave(stranger, trip.id()).andExpect(status().isNotFound());

        assertThat(memberRows(trip.id())).isEqualTo(3);
        assertThat(departures(trip.id())).isZero();
        assertThat(storedStatus(pending)).isEqualTo("PENDING");
    }

    @Test
    void departureRevokesTheUserBoundInvitationAndLeavingAlsoTheVerifiedEmailOne() throws Exception {
        for (boolean leaves : new boolean[] {true, false}) {
            Person bea = person();
            Trip trip = tripWith(bea);
            UUID byUser = seedUserInvitation(trip.id(), trip.owner(), bea.id(), "PENDING", 60);
            UUID byEmail = seedPending(trip.id(), trip.owner(), bea.email());
            UUID someoneElse = seedPending(trip.id(), trip.owner(), uniqueEmail());
            String usersEmail = uniqueEmail();
            jdbc.update("UPDATE users SET email = ? WHERE id = ?", usersEmail, bea.id());
            UUID toUsersEmail = seedPending(trip.id(), trip.owner(), usersEmail);
            Trip elsewhere = new Trip(trip.owner(), sqlTrip(trip.owner(), "2027-06-01"));
            UUID otherTrip = seedUserInvitation(elsewhere.id(), elsewhere.owner(), bea.id(), "PENDING", 60);
            int sends = sendRows(trip.id());

            depart(leaves, trip, bea).andExpect(status().isNoContent());

            assertThat(storedStatus(byUser)).isEqualTo("REVOKED");
            assertThat(invitation(byUser).get("responded_at")).isNotNull();
            assertThat(storedStatus(byEmail)).isEqualTo(leaves ? "REVOKED" : "PENDING");
            assertThat(storedStatus(someoneElse)).isEqualTo("PENDING");
            assertThat(storedStatus(toUsersEmail)).isEqualTo("PENDING"); // users.email is never used
            assertThat(storedStatus(otherTrip)).isEqualTo("PENDING");
            assertThat(sendRows(trip.id())).isEqualTo(sends);
        }
    }

    @Test
    void terminalAndExpiredInvitationsKeepTheirHistory() throws Exception {
        Person bea = person();
        Trip trip = tripWith(bea);
        UUID declined = seedInvitation(trip.id(), trip.owner(), bea.email(), "DECLINED", 300);
        UUID accepted = seedUserInvitation(trip.id(), trip.owner(), bea.id(), "ACCEPTED", 300);
        UUID expired = seedPending(trip.id(), trip.owner(), bea.email());
        backdateToExpired(expired);
        List<Map<String, Object>> before = List.of(invitation(declined), invitation(accepted), invitation(expired));

        leave(bea.id(), trip.id()).andExpect(status().isNoContent());

        assertThat(List.of(invitation(declined), invitation(accepted), invitation(expired))).isEqualTo(before);
    }

    @Test
    void anOlderInvitationNothingCouldLinkToTheMemberStillCannotBringThemBack() throws Exception {
        for (boolean leaves : new boolean[] {true, false}) {
            Person bea = person();
            Trip trip = tripWith(bea);
            String otherAddress = uniqueEmail();
            UUID old = seedPending(trip.id(), trip.owner(), otherAddress);

            depart(leaves, trip, bea).andExpect(status().isNoContent());
            emails.verified(bea.id(), otherAddress); // the account now proves that other address

            assertThat(bodyOf(listMine(bea.id()))).doesNotContain(old.toString());
            assertThat(bodyOf(getMine(bea.id(), old).andExpect(status().isOk())))
                    .contains("\"status\":\"REVOKED\"").doesNotContain("\"trip\"", "invitedBy");
            assertThat(codeOf(accept(bea.id(), old).andExpect(status().isGone()))).isEqualTo("invitation_revoked");
            decline(bea.id(), old).andExpect(status().isGone());
            assertThat(isMember(trip.id(), bea.id())).isFalse();
            // Only for the account that departed: nothing was written, and another holder of the address is fine.
            assertThat(storedStatus(old)).isEqualTo("PENDING");
            Person newcomer = new Person(insertUser("Cal"), otherAddress);
            emails.verified(newcomer.id(), otherAddress);
            accept(newcomer.id(), old).andExpect(status().isOk());
        }
    }

    @Test
    void noInvitationFromBeforeTheDepartureShowsTheTripAgainWhateverItsStatus() throws Exception {
        Person bea = person();
        UUID owner = insertUser("Ola");
        Trip trip = new Trip(owner, sqlTrip(owner, "2027-05-01"));
        UUID accepted = inviteVia(owner, trip.id(), bea.email());
        accept(bea.id(), accepted).andExpect(status().isOk());
        UUID declined = seedInvitation(trip.id(), owner, bea.email(), "DECLINED", 300);
        String otherAddress = uniqueEmail();
        UUID voided = seedPending(trip.id(), owner, otherAddress);
        assertThat(bodyOf(getMine(bea.id(), accepted))).contains("\"trip\"");

        removeMember(owner, trip.id(), bea.id()).andExpect(status().isNoContent());

        for (UUID id : new UUID[] {accepted, declined}) {
            assertThat(bodyOf(getMine(bea.id(), id).andExpect(status().isOk())))
                    .doesNotContain("\"trip\"", "invitedBy");
        }
        // The voided one later expires and is stored EXPIRED: still nothing about the trip.
        backdateToExpired(voided);
        inviteEmail(owner, trip.id(), uniqueEmail()).andExpect(status().isCreated());
        assertThat(storedStatus(voided)).isEqualTo("EXPIRED");
        emails.verified(bea.id(), otherAddress);
        assertThat(bodyOf(getMine(bea.id(), voided).andExpect(status().isOk())))
                .contains("EXPIRED").doesNotContain("\"trip\"", "invitedBy");
        // A new invitation shows the trip again.
        emails.verified(bea.id(), bea.email());
        UUID fresh = inviteVia(owner, trip.id(), bea.email());
        assertThat(bodyOf(getMine(bea.id(), fresh))).contains("\"trip\"", "invitedBy");
    }

    /** Holds the trip row lock in another transaction: leaving and removal must wait for it. */
    @Test
    void leavingAndRemovalWaitForTheTripLock() throws Exception {
        for (boolean leaves : new boolean[] {true, false}) {
            Person bea = person();
            Trip trip = tripWith(bea);
            var locked = new java.util.concurrent.CountDownLatch(1);
            var release = new java.util.concurrent.CountDownLatch(1);
            var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
            try {
                var holder = pool.submit(() -> tx.executeWithoutResult(s -> {
                    jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", trip.id());
                    locked.countDown();
                    uncheck(() -> release.await(30, java.util.concurrent.TimeUnit.SECONDS));
                }));
                assertThat(locked.await(30, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                var departure = pool.submit(() -> statusOf(depart(leaves, trip, bea)));
                Thread.sleep(500);
                assertThat(departure.isDone()).isFalse();
                assertThat(isMember(trip.id(), bea.id())).isTrue();

                release.countDown();

                holder.get(30, java.util.concurrent.TimeUnit.SECONDS);
                assertThat(departure.get(30, java.util.concurrent.TimeUnit.SECONDS)).isEqualTo(204);
                assertThat(isMember(trip.id(), bea.id())).isFalse();
            } finally {
                release.countDown();
                pool.shutdownNow();
            }
        }
    }

    @Test
    void anOldInvitationCannotBeAcceptedButANewOneCanAndAgainAfterASecondDeparture() throws Exception {
        for (boolean leaves : new boolean[] {true, false}) {
            Person bea = person();
            UUID owner = insertUser("Ola");
            Trip trip = new Trip(owner, sqlTrip(owner, "2027-05-01"));
            UUID first = inviteVia(trip.owner(), trip.id(), bea.email());
            accept(bea.id(), first).andExpect(status().isOk());
            depart(leaves, trip, bea).andExpect(status().isNoContent());
            accept(bea.id(), first).andExpect(status().isGone());

            UUID second = inviteVia(trip.owner(), trip.id(), bea.email());
            assertThat(bodyOf(listMine(bea.id()))).contains(second.toString());
            accept(bea.id(), second).andExpect(status().isOk());
            assertThat(roleIn(trip.id(), bea.id())).isEqualTo("MEMBER");

            depart(leaves, trip, bea).andExpect(status().isNoContent());
            accept(bea.id(), second).andExpect(status().isGone());
            UUID third = inviteVia(trip.owner(), trip.id(), bea.email());
            accept(bea.id(), third).andExpect(status().isOk());
            assertThat(departures(trip.id())).isEqualTo(1);
        }
    }

    @Test
    void theFreedSeatCanBeTakenAgain() throws Exception {
        Person bea = person();
        Trip trip = tripWith(bea);
        fillTripTo(trip.id(), 50);
        Person cal = person();
        UUID invite = seedPending(trip.id(), trip.owner(), cal.email()); // past the cap check
        assertThat(codeOf(accept(cal.id(), invite).andExpect(status().isConflict()))).isEqualTo("trip_full");

        leave(bea.id(), trip.id()).andExpect(status().isNoContent());

        accept(cal.id(), invite).andExpect(status().isOk());
        assertThat(memberRows(trip.id())).isEqualTo(50);
    }

    @Test
    void aFailingCleanupLeavesTheMembershipAndTheInvitationsUntouched() throws Exception {
        for (boolean leaves : new boolean[] {true, false}) {
            Person bea = person();
            Trip trip = tripWith(bea);
            UUID pending = seedUserInvitation(trip.id(), trip.owner(), bea.id(), "PENDING", 60);
            // A trigger on this one row makes the revocation fail after the delete and the departure record.
            String name = "t43e_" + UUID.randomUUID().toString().replace("-", "");
            jdbc.execute("CREATE FUNCTION " + name + "() RETURNS trigger LANGUAGE plpgsql AS "
                    + "'BEGIN RAISE EXCEPTION ''forced''; END'");
            jdbc.execute("CREATE TRIGGER " + name + " BEFORE UPDATE ON trip_invitations FOR EACH ROW "
                    + "WHEN (OLD.id = '" + pending + "') EXECUTE FUNCTION " + name + "()");
            try {
                depart(leaves, trip, bea).andExpect(status().isInternalServerError());
            } finally {
                jdbc.execute("DROP TRIGGER " + name + " ON trip_invitations");
                jdbc.execute("DROP FUNCTION " + name + "()");
            }

            assertThat(isMember(trip.id(), bea.id())).isTrue();
            assertThat(departures(trip.id())).isZero();
            assertThat(storedStatus(pending)).isEqualTo("PENDING");
        }
    }

    @Test
    void deletingTheTripRemovesItsDepartureRecords() throws Exception {
        Person bea = person();
        Trip trip = tripWith(bea);
        leave(bea.id(), trip.id()).andExpect(status().isNoContent());
        assertThat(departures(trip.id())).isEqualTo(1);

        deleteTrip(trip.owner(), trip.id()).andExpect(status().isNoContent());

        assertThat(departures(trip.id())).isZero();
    }

    // ---- races

    @Test
    void acceptingASecondInvitationWhileBeingRemovedNeverLeavesTheAccountAMember() throws Exception {
        // The member holds an invitation to an address nothing links to them until they accept it.
        for (int round = 0; round < 20; round++) {
            boolean leaves = round % 2 == 0;
            Person bea = person();
            Trip trip = tripWith(bea);
            UUID second = seedPending(trip.id(), trip.owner(), bea.email());
            List<Callable<ResultActions>> tasks = List.of(() -> accept(bea.id(), second),
                    () -> depart(leaves, trip, bea));

            List<ResultActions> results = runTogether(tasks);

            assertThat(statusOf(results.get(1))).isEqualTo(204);
            assertThat(statusOf(results.get(0))).isIn(200, 410);
            assertThat(isMember(trip.id(), bea.id())).isFalse();
            // Accepted before the departure; otherwise revoked (leaving, verified email) or left, void.
            assertThat(storedStatus(second))
                    .isEqualTo(statusOf(results.get(0)) == 200 ? "ACCEPTED" : leaves ? "REVOKED" : "PENDING");
            accept(bea.id(), second).andExpect(status().isGone());
            assertThat(isMember(trip.id(), bea.id())).isFalse();
        }
    }

    @Test
    void aFirstAcceptRacingARemovalEndsInASerialState() throws Exception {
        for (int round = 0; round < 12; round++) {
            Person bea = person();
            UUID owner = insertUser("Ola");
            Trip trip = new Trip(owner, sqlTrip(owner, "2027-05-01"));
            UUID invite = seedPending(trip.id(), owner, bea.email());
            List<Callable<ResultActions>> tasks = List.of(() -> accept(bea.id(), invite),
                    () -> removeMember(owner, trip.id(), bea.id()));

            List<ResultActions> results = runTogether(tasks);

            assertThat(statusOf(results.get(0))).isEqualTo(200);
            boolean removed = statusOf(results.get(1)) == 204;
            assertThat(statusOf(results.get(1))).isIn(204, 404);
            assertThat(isMember(trip.id(), bea.id())).isEqualTo(!removed);
        }
    }

    @Test
    void aNewInvitationCreatedWhileLeavingIsEitherRevokedOrUsableAsANewOne() throws Exception {
        for (int round = 0; round < 12; round++) {
            Person bea = person();
            Trip trip = tripWith(bea);
            String address = uniqueEmail(); // not the member's known address: the owner's create is allowed
            List<Callable<ResultActions>> tasks = List.of(() -> leave(bea.id(), trip.id()),
                    () -> inviteEmail(trip.owner(), trip.id(), address));

            List<ResultActions> results = runTogether(tasks);

            assertThat(statusOf(results.get(0))).isEqualTo(204);
            assertThat(statusOf(results.get(1))).isEqualTo(201);
            UUID invite = idOf(results.get(1));
            boolean older = jdbc.queryForObject("SELECT i.created_at <= d.departed_at FROM trip_invitations i "
                    + "JOIN trip_departures d USING (trip_id) WHERE i.id = ?", Boolean.class, invite);
            emails.verified(bea.id(), address);
            accept(bea.id(), invite).andExpect(older ? status().isGone() : status().isOk());
        }
    }

    @Test
    void concurrentDuplicateRemovalsAndLeavesHaveExactlyOneWinner() throws Exception {
        for (boolean leaves : new boolean[] {true, false}) {
            Person bea = person();
            Trip trip = tripWith(bea);
            List<Callable<ResultActions>> tasks = java.util.Collections.nCopies(6, () -> depart(leaves, trip, bea));

            List<ResultActions> results = runTogether(tasks);

            assertThat(results).filteredOn(r -> statusOf(r) == 204).hasSize(1);
            assertThat(results).filteredOn(r -> statusOf(r) == 404).hasSize(5);
            assertThat(departures(trip.id())).isEqualTo(1);
        }
    }
}
