package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

/**
 * The races of owner-managed invitations against real PostgreSQL (threads released together by a latch, see
 * {@link TripDbTestSupport#runTogether}). Every outcome must be a legal status code (never a 500) and the final
 * database state must be one that some serial order could have produced.
 */
@TripDbTest
class TripInvitationConcurrencyTest extends TripInvitationTestSupport {

    private record Outcome(int status, String body, String retryAfter) {
    }

    private Callable<Outcome> create(UUID user, UUID trip, String email) {
        return () -> {
            MvcResult r = invite(user, trip, emailBody(email)).andReturn();
            return new Outcome(r.getResponse().getStatus(), r.getResponse().getContentAsString(),
                    r.getResponse().getHeader("Retry-After"));
        };
    }

    private static long count(List<Outcome> outcomes, int status) {
        return outcomes.stream().filter(o -> o.status() == status).count();
    }

    private static long count(List<Outcome> outcomes, int status, String code) {
        return outcomes.stream().filter(o -> o.status() == status && o.body().contains("\"code\":\"" + code + "\"")).count();
    }

    @Test
    void concurrentCreatesOfTheSameEmailStoreExactlyOnePendingInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            tasks.add(create(owner, trip, i % 2 == 0 ? email : " " + email.toUpperCase() + " "));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 201)).isEqualTo(1);
        assertThat(count(outcomes, 409, "already_pending")).isEqualTo(11);
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(1);
        assertThat(invitationRows(trip)).isEqualTo(1);
    }

    @Test
    void concurrentCreatesOfDistinctEmailsStopAtThePendingLimit() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 40; i++) {
            tasks.add(create(owner, trip, uniqueEmail()));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 201)).isEqualTo(20);
        assertThat(count(outcomes, 429, "pending_limit_reached")).isEqualTo(20);
        assertThat(outcomes).allSatisfy(o -> assertThat(o.status()).isIn(201, 429));
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(20);
    }

    @Test
    void concurrentCreatesStopAtTheHourlyLimitCountingRevokedAndExpiredSendsToo() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 29; i++) { // revoked / expired sends still count; none is pending
            seedInvitation(trip, owner, uniqueEmail(), i % 2 == 0 ? "REVOKED" : "EXPIRED", 300 + i);
        }
        for (int i = 0; i < 25; i++) { // outside the window: not counted
            seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 4000 + i);
        }
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            tasks.add(create(owner, trip, uniqueEmail()));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 201)).isEqualTo(1);
        assertThat(count(outcomes, 429, "hourly_limit_reached")).isEqualTo(11);
        assertThat(outcomes).filteredOn(o -> o.status() == 429).allSatisfy(o ->
                assertThat(Long.parseLong(o.retryAfter())).isBetween(1L, 3600L));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ? "
                + "AND last_sent_at > now() - interval '1 hour'", Integer.class, trip)).isEqualTo(30);
    }

    @Test
    void invitationsToTwoTripsOfTheSameOwnerDoNotInterfere() throws Exception {
        UUID owner = newUser();
        UUID tripA = createdTrip(owner);
        UUID tripB = createdTrip(owner);
        String email = uniqueEmail();

        List<Outcome> outcomes = runTogether(List.of(create(owner, tripA, email), create(owner, tripB, email)));

        assertThat(count(outcomes, 201)).isEqualTo(2);
        assertThat(invitationRows(tripA, "PENDING")).isEqualTo(1);
        assertThat(invitationRows(tripB, "PENDING")).isEqualTo(1);
    }

    @Test
    void pendingInvitationsReserveNoMembershipSlotSoAFortyNineMemberTripAcceptsConcurrentInvitationsUpToThePendingCap()
            throws Exception {
        // 49 members: invitations never count as members, so pending ones never cause trip_full; only the pending
        // cap (20) stops them. (Exactly 50 members => 409 trip_full and 49 => 201 is covered sequentially by
        // TripInvitationApiTest#aTripWithFiftyMembersIsFullAndWithFortyNineIsNot.)
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 48; i++) {
            newMemberOf(trip);
        }
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 24; i++) {
            tasks.add(create(owner, trip, uniqueEmail()));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 201)).isEqualTo(20);
        assertThat(count(outcomes, 429, "pending_limit_reached")).isEqualTo(4);
        assertThat(count(outcomes, 409)).isZero(); // never trip_full: pending invitations are not members
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(20);
        assertThat(memberRows(trip)).isEqualTo(49);
    }

    /** Asserts the state after one create + one revoke of the same email, whatever order the lock serialized them in. */
    private void assertCreateAndRevokeOutcome(UUID trip, UUID original, String email, int createStatus, int revokeStatus,
            int membersBefore) {
        // Both go through the trip row lock, so the only serial orders are revoke-then-create (201, a new PENDING
        // row next to the REVOKED original) and create-then-revoke (409 already_pending, the original REVOKED).
        // The revoke of a pending, unexpired invitation is 204 in both (never 404/409: the row exists and is open).
        assertThat(revokeStatus).isEqualTo(204);
        assertThat(createStatus).isIn(201, 409);
        assertThat(storedStatus(original)).isEqualTo("REVOKED");
        int pending = jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ? "
                + "AND invitee_email = ? AND status = 'PENDING'", Integer.class, trip, email);
        int total = jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ? AND invitee_email = ?",
                Integer.class, trip, email);
        if (createStatus == 201) {
            assertThat(pending).as("a successful create leaves exactly one PENDING row").isEqualTo(1);
            assertThat(total).isEqualTo(2);
        } else {
            assertThat(pending).as("a rejected create leaves no PENDING row (revoke ran after it)").isZero();
            assertThat(total).isEqualTo(1);
        }
        // every row of the trip is valid: only these statuses, and nothing outside this trip's rows
        assertThat(jdbc.queryForList("SELECT DISTINCT status FROM trip_invitations WHERE trip_id = ?", String.class, trip))
                .isSubsetOf("PENDING", "REVOKED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitations i LEFT JOIN trips t ON t.id = i.trip_id "
                + "WHERE i.trip_id = ? AND t.id IS NULL", Integer.class, trip)).as("no orphan rows").isZero();
        assertThat(memberRows(trip)).as("membership untouched").isEqualTo(membersBefore);
    }

    @Test
    void createRacingARevokeOfThePendingInvitationOfTheSameEmailAlwaysEndsInASerializableState() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        int members = memberRows(trip);
        for (int round = 0; round < 15; round++) {
            String email = uniqueEmail();
            UUID existing = idOf(inviteEmail(owner, trip, email).andExpect(org.springframework.test.web.servlet.result
                    .MockMvcResultMatchers.status().isCreated()));
            List<Callable<Outcome>> tasks = List.of(create(owner, trip, email), () -> {
                MvcResult r = revokeInvitation(owner, trip, existing).andReturn();
                return new Outcome(r.getResponse().getStatus(), r.getResponse().getContentAsString(), null);
            });

            List<Outcome> outcomes = runTogether(tasks);

            Outcome create = outcomes.get(0);
            if (create.status() == 409) {
                assertThat(create.body()).contains("\"code\":\"already_pending\"");
            }
            assertCreateAndRevokeOutcome(trip, existing, email, create.status(), outcomes.get(1).status(), members);
        }
    }

    @Test
    void createThenRevokeInThatOrderRejectsTheCreateAndRevokesTheOriginal() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        int members = memberRows(trip);
        String email = uniqueEmail();
        UUID existing = seedPending(trip, owner, email);

        int create = inviteEmail(owner, trip, email).andReturn().getResponse().getStatus();
        int revoke = revokeInvitation(owner, trip, existing).andReturn().getResponse().getStatus();

        assertThat(create).isEqualTo(409);
        assertCreateAndRevokeOutcome(trip, existing, email, create, revoke, members);
    }

    @Test
    void revokeThenCreateInThatOrderRevokesTheOriginalAndStoresANewPendingInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        int members = memberRows(trip);
        String email = uniqueEmail();
        UUID existing = seedPending(trip, owner, email);

        int revoke = revokeInvitation(owner, trip, existing).andReturn().getResponse().getStatus();
        int create = inviteEmail(owner, trip, email).andReturn().getResponse().getStatus();

        assertThat(create).isEqualTo(201);
        assertCreateAndRevokeOutcome(trip, existing, email, create, revoke, members);
    }

    @Test
    void concurrentRevokesOfTheSameInvitationAllSucceedAndStoreOneRevocation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID id = seedPending(trip, owner, uniqueEmail());
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            tasks.add(() -> {
                MvcResult r = revokeInvitation(owner, trip, id).andReturn();
                return new Outcome(r.getResponse().getStatus(), "", null);
            });
        }
        assertThat(runTogether(tasks)).allSatisfy(o -> assertThat(o.status()).isEqualTo(204));
        assertThat(storedStatus(id)).isEqualTo("REVOKED");
    }

    @Test
    void deletingTheTripRacingCreateRevokeAndListNeverFailsAndLeavesNoInvitations() throws Exception {
        UUID owner = newUser();
        for (int round = 0; round < 12; round++) {
            UUID trip = createdTrip(owner);
            UUID existing = seedPending(trip, owner, uniqueEmail());
            List<Callable<Outcome>> tasks = List.of(
                    () -> {
                        MvcResult r = deleteTrip(owner, trip).andReturn();
                        return new Outcome(r.getResponse().getStatus(), "", null);
                    },
                    create(owner, trip, uniqueEmail()),
                    create(owner, trip, uniqueEmail()),
                    () -> {
                        MvcResult r = revokeInvitation(owner, trip, existing).andReturn();
                        return new Outcome(r.getResponse().getStatus(), r.getResponse().getContentAsString(), null);
                    },
                    () -> {
                        MvcResult r = listInvitations(owner, trip, "?status=ALL").andReturn();
                        return new Outcome(r.getResponse().getStatus(), "", null);
                    });

            List<Outcome> outcomes = runTogether(tasks);

            assertThat(outcomes.get(0).status()).isEqualTo(204);
            assertThat(outcomes.get(1).status()).isIn(201, 404);
            assertThat(outcomes.get(2).status()).isIn(201, 404);
            assertThat(outcomes.get(3).status()).isIn(204, 404);
            assertThat(outcomes.get(4).status()).isIn(200, 404);
            assertThat(tripExists(trip)).isZero();
            assertThat(invitationRows(trip)).isZero(); // cascade: no orphans
        }
    }

    @Test
    void removingAMemberRacingCreateNeverBreaksTheInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        String email = uniqueEmail();

        List<Outcome> outcomes = runTogether(List.of(create(owner, trip, email), () -> {
            MvcResult r = removeMember(owner, trip, member).andReturn();
            return new Outcome(r.getResponse().getStatus(), "", null);
        }));

        assertThat(outcomes.get(0).status()).isEqualTo(201);
        assertThat(outcomes.get(1).status()).isEqualTo(204);
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(1);
    }
}
