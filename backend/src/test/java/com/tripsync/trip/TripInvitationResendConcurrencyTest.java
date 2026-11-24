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

/**
 * The races of resend against real PostgreSQL (threads released together by a latch, see
 * {@link TripDbTestSupport#runTogether}). Assertions are on the outcome tables of each round (what some serial
 * order could have produced), never on both interleavings having occurred. Bounded by the 60 s future timeouts of
 * the helper; never a 500.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripInvitationResendConcurrencyTest extends TripInviteeTestSupport {

    private record Outcome(int status, String body, String retryAfter) {
    }

    private static Outcome outcome(MvcResult r) throws Exception {
        return new Outcome(r.getResponse().getStatus(), r.getResponse().getContentAsString(), r.getResponse().getHeader("Retry-After"));
    }

    private Callable<Outcome> resend(UUID user, UUID trip, UUID invitation) {
        return () -> outcome(resendInvitation(user, trip, invitation).andReturn());
    }

    private Callable<Outcome> create(UUID user, UUID trip) {
        return () -> outcome(inviteEmail(user, trip, uniqueEmail()).andReturn());
    }

    private static long count(List<Outcome> outcomes, int status, String code) {
        return outcomes.stream().filter(o -> o.status() == status
                && (code == null || o.body().contains("\"code\":\"" + code + "\""))).count();
    }

    @Test
    void concurrentResendsOfOneInvitationAcceptExactlyOnePerCooldownWindow() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID id = seedInvitation(trip, owner, uniqueEmail(), "PENDING", 120);
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            tasks.add(resend(owner, trip, id));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(count(outcomes, 200, null)).isEqualTo(1);
        assertThat(count(outcomes, 429, "resend_cooldown")).isEqualTo(7);
        assertThat(outcomes).filteredOn(o -> o.status() == 429).allSatisfy(o ->
                assertThat(Long.parseLong(o.retryAfter())).isBetween(1L, 60L));
        assertThat(sendRows(id, "RESEND")).isEqualTo(1);
        assertThat(storedStatus(id)).isEqualTo("PENDING");
    }

    @Test
    void concurrentCreatesAndResendsNeverExceedThirtySendsPerHourInTotal() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 22; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "DECLINED", 300);
        }
        List<UUID> pending = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            pending.add(seedInvitation(trip, owner, uniqueEmail(), "PENDING", 300)); // 28 sends in the window
        }
        List<Callable<Outcome>> tasks = new ArrayList<>();
        for (UUID id : pending) {
            tasks.add(resend(owner, trip, id));
            tasks.add(create(owner, trip));
        }

        List<Outcome> outcomes = runTogether(tasks);

        assertThat(outcomes).allSatisfy(o -> assertThat(o.status()).isIn(200, 201, 429));
        assertThat(count(outcomes, 200, null) + count(outcomes, 201, null)).isEqualTo(2);
        assertThat(count(outcomes, 429, "hourly_limit_reached")).isEqualTo(10);
        assertThat(outcomes).filteredOn(o -> o.status() == 429).allSatisfy(o ->
                assertThat(Long.parseLong(o.retryAfter())).isBetween(1L, 3600L));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitation_sends WHERE trip_id = ? "
                + "AND sent_at > now() - interval '1 hour'", Integer.class, trip)).isEqualTo(30);
    }

    @Test
    void resendRacingRevokeEndsRevokedAndASendEventExistsOnlyIfTheResendWon() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int round = 0; round < 12; round++) {
            UUID id = seedInvitation(trip, owner, uniqueEmail(), "PENDING", 120);
            List<Callable<Outcome>> tasks = List.of(resend(owner, trip, id), () ->
                    outcome(revokeInvitation(owner, trip, id).andReturn()));

            List<Outcome> outcomes = runTogether(tasks);

            Outcome resend = outcomes.get(0);
            assertThat(resend.status()).isIn(200, 409);
            if (resend.status() == 409) {
                assertThat(resend.body()).contains("\"code\":\"invitation_not_pending\"");
            }
            assertThat(outcomes.get(1).status()).isEqualTo(204);
            assertThat(storedStatus(id)).isEqualTo("REVOKED");
            assertThat(sendRows(id, "RESEND")).isEqualTo(resend.status() == 200 ? 1 : 0);
        }
    }

    @Test
    void resendRacingTheInviteesAcceptIsConsistent() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int round = 0; round < 10; round++) {
            String email = uniqueEmail();
            UUID id = seedInvitation(trip, owner, email, "PENDING", 120);
            UUID me = invitee(email);
            List<Callable<Outcome>> tasks = List.of(resend(owner, trip, id), () ->
                    outcome(accept(me, id).andReturn()));

            List<Outcome> outcomes = runTogether(tasks);

            Outcome resend = outcomes.get(0);
            assertThat(resend.status()).isIn(200, 409);
            assertThat(outcomes.get(1).status()).isEqualTo(200); // a resend never makes an invitation unacceptable
            assertThat(storedStatus(id)).isEqualTo("ACCEPTED");
            assertThat(isMember(trip, me)).isTrue();
            assertThat(sendRows(id, "RESEND")).isEqualTo(resend.status() == 200 ? 1 : 0);
        }
    }

    @Test
    void resendRacingTripDeletionNeverFailsAndLeavesNoOrphans() throws Exception {
        UUID owner = newUser();
        for (int round = 0; round < 10; round++) {
            UUID trip = createdTrip(owner);
            UUID id = seedInvitation(trip, owner, uniqueEmail(), "PENDING", 120);
            List<Callable<Outcome>> tasks = List.of(resend(owner, trip, id), () -> outcome(deleteTrip(owner, trip).andReturn()));

            List<Outcome> outcomes = runTogether(tasks);

            assertThat(outcomes.get(0).status()).isIn(200, 404);
            assertThat(outcomes.get(1).status()).isEqualTo(204);
            assertThat(tripExists(trip)).isZero();
            assertThat(invitationRows(trip)).isZero();
            assertThat(sendRows(trip)).isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitation_sends WHERE invitation_id = ?",
                    Integer.class, id)).isZero();
        }
    }
}
