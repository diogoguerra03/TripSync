package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/**
 * Resend (phase 4.3B-3) end to end against real PostgreSQL: authorization, states, the 60 s cooldown, the
 * rolling-hour limit over send EVENTS (creations and resends), Retry-After from the database clock, no expiry
 * extension, cascade of send events.
 */
@TripDbTest
class TripInvitationResendApiTest extends TripInvitationTestSupport {

    private static final String NOT_FOUND = "Invitation not found.";

    private Instant lastSentAt(UUID id) {
        return jdbc.queryForObject("SELECT last_sent_at FROM trip_invitations WHERE id = ?", Timestamp.class, id).toInstant();
    }

    private Instant expiresAt(UUID id) {
        return jdbc.queryForObject("SELECT expires_at FROM trip_invitations WHERE id = ?", Timestamp.class, id).toInstant();
    }

    private static long retryAfter(ResultActions result) {
        return Long.parseLong(result.andReturn().getResponse().getHeader("Retry-After"));
    }

    // ---- happy path

    @Test
    void resendMovesLastSentAtKeepsExpiryAddsOneResendEventAndReturnsTheInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = idOf(inviteEmail(owner, trip, email).andExpect(status().isCreated()));
        backdateLastSend(id, 120);
        Instant sentBefore = lastSentAt(id);
        Instant expiresBefore = expiresAt(id);

        ResultActions result = resendInvitation(owner, trip, id).andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.id").value(id.toString()))
                .andExpect(jsonPath("$.tripId").value(trip.toString()))
                .andExpect(jsonPath("$.inviteeEmail").value(email))
                .andExpect(jsonPath("$.status").value("PENDING"));
        JsonNode body = json(result);

        assertThat(body.propertyNames()).containsExactlyInAnyOrder("id", "tripId", "inviteeType", "inviteeEmail", "inviteeUsername", "status",
                "createdAt", "lastSentAt", "expiresAt");
        assertThat(lastSentAt(id)).isAfter(sentBefore);
        assertThat(Instant.parse(body.get("lastSentAt").asString())).isEqualTo(lastSentAt(id));
        assertThat(expiresAt(id)).isEqualTo(expiresBefore); // NOT extended
        assertThat(Instant.parse(body.get("expiresAt").asString())).isEqualTo(expiresBefore);
        assertThat(sendRows(id, "RESEND")).isEqualTo(1);
        assertThat(sendRows(id, "CREATE")).isEqualTo(1);
        assertThat(storedStatus(id)).isEqualTo("PENDING");
        // the send event carries the same instant as last_sent_at
        assertThat(jdbc.queryForObject("SELECT sent_at FROM trip_invitation_sends WHERE invitation_id = ? AND kind = 'RESEND'",
                Timestamp.class, id).toInstant()).isEqualTo(lastSentAt(id));
    }

    private static JsonNode json(ResultActions result) throws Exception {
        return JSON.readTree(bodyOf(result));
    }

    @Test
    void createWritesItsCreateEventInTheSameStatementAsTheInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);

        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));

        assertThat(sendRows(id, "CREATE")).isEqualTo(1);
        assertThat(sendRows(trip)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT s.sent_at = i.created_at AND i.created_at = i.last_sent_at "
                + "FROM trip_invitation_sends s JOIN trip_invitations i ON i.id = s.invitation_id WHERE i.id = ?",
                Boolean.class, id)).isTrue();
    }

    // ---- authorization

    @Test
    void authorizationMatrix() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        UUID stranger = insertUser();
        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));
        backdateLastSend(id, 120);

        resendInvitation(member, trip, id).andExpect(status().isForbidden());
        String missingTrip = bodyOf(resendInvitation(stranger, UUID.randomUUID(), id).andExpect(status().isNotFound()));
        String nonMember = bodyOf(resendInvitation(stranger, trip, id).andExpect(status().isNotFound()));
        assertThat(nonMember).isEqualTo(missingTrip); // identical to a missing trip
        assertThat(sendRows(id, "RESEND")).isZero(); // nothing was written by the rejected callers

        mockMvc.perform(post("/api/v1/trips/" + trip + "/invitations/" + id + "/resend")).andExpect(status().isUnauthorized());
        resendInvitation(owner, "not-a-uuid", id).andExpect(status().isBadRequest());
        resendInvitation(owner, trip, "not-a-uuid").andExpect(status().isBadRequest());
        resendInvitation(owner, "3-3-3-3-3", id).andExpect(status().isBadRequest());
        resendInvitation(owner, trip, "3-3-3-3-3").andExpect(status().isBadRequest());

        resendInvitation(owner, trip, id).andExpect(status().isOk());
        assertThat(sendRows(id, "RESEND")).isEqualTo(1);
    }

    @Test
    void anInvitationOfAnotherTripIs404EvenForItsOwnerAndWritesNothing() throws Exception {
        UUID owner = newUser();
        UUID tripA = createdTrip(owner);
        UUID tripB = createdTrip(owner);
        UUID inB = idOf(inviteEmail(owner, tripB, uniqueEmail()).andExpect(status().isCreated()));
        backdateLastSend(inB, 120);
        Instant before = lastSentAt(inB);

        resendInvitation(owner, tripA, inB).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        resendInvitation(owner, tripA, UUID.randomUUID()).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value(NOT_FOUND));

        assertThat(lastSentAt(inB)).isEqualTo(before);
        assertThat(sendRows(inB, "RESEND")).isZero();
    }

    // ---- states

    @Test
    void onlyAPendingUnexpiredInvitationCanBeResentTheOthersAre409AndWriteNothing() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        List<UUID> ids = new ArrayList<>();
        for (String stored : new String[] {"REVOKED", "ACCEPTED", "DECLINED", "EXPIRED"}) {
            ids.add(seedInvitation(trip, owner, uniqueEmail(), stored, 600));
        }
        UUID effectivelyExpired = seedPending(trip, owner, uniqueEmail());
        backdateToExpired(effectivelyExpired); // stored PENDING, past expires_at
        ids.add(effectivelyExpired);
        int sendsBefore = sendRows(trip);

        for (UUID id : ids) {
            Instant before = lastSentAt(id);
            String stored = storedStatus(id);
            resendInvitation(owner, trip, id).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("invitation_not_pending"))
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
            assertThat(lastSentAt(id)).isEqualTo(before);
            assertThat(storedStatus(id)).isEqualTo(stored); // not even the lazy EXPIRED flip
            assertThat(sendRows(id, "RESEND")).isZero();
        }
        assertThat(sendRows(trip)).isEqualTo(sendsBefore);
    }

    // ---- cooldown

    @Test
    void theCooldownIs60SecondsFromLastSentAtWithRetryAfterFromTheDatabaseClock() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));

        ResultActions fresh = resendInvitation(owner, trip, id).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("resend_cooldown"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        assertThat(retryAfter(fresh)).isBetween(1L, 60L);

        backdateLastSend(id, 59);
        ResultActions almost = resendInvitation(owner, trip, id).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("resend_cooldown"));
        assertThat(retryAfter(almost)).isBetween(1L, 2L);
        assertThat(sendRows(id, "RESEND")).isZero(); // rejected attempts write nothing

        backdateLastSend(id, 61);
        resendInvitation(owner, trip, id).andExpect(status().isOk());
        assertThat(sendRows(id, "RESEND")).isEqualTo(1);
        // the accepted resend restarted the cooldown
        assertThat(retryAfter(resendInvitation(owner, trip, id).andExpect(status().isTooManyRequests()))).isBetween(1L, 60L);
        assertThat(sendRows(id, "RESEND")).isEqualTo(1);
    }

    // ---- rolling hour over send events

    @Test
    void rowBasedCountingWouldUndercountResendsTheEventCountDoesNot() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 20; i++) { // 20 invitations created 10 minutes ago
            ids.add(seedInvitation(trip, owner, uniqueEmail(), "PENDING", 600));
        }
        for (int i = 0; i < 10; i++) { // 10 accepted resends: 30 sends in the hour
            resendInvitation(owner, trip, ids.get(i)).andExpect(status().isOk());
        }

        // The V4 way: one row per invitation, counted by last_sent_at. A resent row counts once (the earlier send
        // of that row is no longer in the count once last_sent_at moved): the count stays 20 although 30 sends
        // happened, so the cap could never have been enforced for resends.
        int rowBased = jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ? "
                + "AND last_sent_at > now() - interval '1 hour'", Integer.class, trip);
        int eventBased = jdbc.queryForObject("SELECT count(*) FROM trip_invitation_sends WHERE trip_id = ? "
                + "AND sent_at > now() - interval '1 hour'", Integer.class, trip);
        assertThat(rowBased).isEqualTo(20);
        assertThat(eventBased).isEqualTo(30);

        // the application enforces the event count: the 31st send (a resend) is refused
        resendInvitation(owner, trip, ids.get(10)).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"));
        assertThat(sendRows(trip)).isEqualTo(30);
    }

    @Test
    void twentyNineSendsAreFineTheThirtiethIsTheLastRetryAfterComesFromTheOldestCountedSend() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 40; i++) { // older than an hour: not counted
            seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 3601 + i);
        }
        seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 3570); // oldest counted: leaves the window in ~30 s
        for (int i = 0; i < 26; i++) { // terminal invitations' sends still count
            seedInvitation(trip, owner, uniqueEmail(), i % 2 == 0 ? "EXPIRED" : "DECLINED", 600);
        }
        UUID a = seedInvitation(trip, owner, uniqueEmail(), "PENDING", 600);
        UUID b = seedInvitation(trip, owner, uniqueEmail(), "PENDING", 600);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitation_sends WHERE trip_id = ? "
                + "AND sent_at > now() - interval '1 hour'", Integer.class, trip)).isEqualTo(29);

        resendInvitation(owner, trip, a).andExpect(status().isOk()); // the 30th

        ResultActions limited = resendInvitation(owner, trip, b).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"));
        assertThat(retryAfter(limited)).isBetween(1L, 31L);
        assertThat(sendRows(b, "RESEND")).isZero();
        assertThat(lastSentAt(b)).isBefore(Instant.now().minusSeconds(500)); // untouched
    }

    @Test
    void whenSeveralSendsBlockRetryAfterIsTheTimeUntilTheCountDropsBelowTheCap() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        // 32 counted sends: 3 old ones leave at +20 s, +40 s, +60 s, then 29 remain: the count is below 30 only
        // after the THIRD oldest has left (not the first)
        UUID old1 = seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 3580);
        UUID old2 = seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 3560);
        UUID old3 = seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 3540);
        for (int i = 0; i < 28; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 300);
        }
        UUID target = seedInvitation(trip, owner, uniqueEmail(), "PENDING", 300); // 32 sends in total
        assertThat(List.of(old1, old2, old3)).hasSize(3);

        ResultActions limited = resendInvitation(owner, trip, target).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"));

        assertThat(retryAfter(limited)).isBetween(55L, 61L); // old3 leaves 3600 - 3540 = 60 s from now
    }

    @Test
    void createAndResendShareTheSameLimit() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 29; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "DECLINED", 300);
        }
        UUID pending = seedInvitation(trip, owner, uniqueEmail(), "PENDING", 300); // 30 sends

        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"));
        resendInvitation(owner, trip, pending).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"));
        assertThat(sendRows(trip)).isEqualTo(30);
    }

    @Test
    void theCooldownIsCheckedBeforeTheHourlyLimit() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 29; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "DECLINED", 300);
        }
        UUID fresh = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated())); // the 30th

        resendInvitation(owner, trip, fresh).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("resend_cooldown"));
    }

    @Test
    void sendEventsOfOtherTripsDoNotCount() throws Exception {
        UUID owner = newUser();
        UUID busy = createdTrip(owner);
        UUID quiet = createdTrip(owner);
        for (int i = 0; i < 30; i++) {
            seedInvitation(busy, owner, uniqueEmail(), "DECLINED", 300);
        }
        UUID id = seedInvitation(quiet, owner, uniqueEmail(), "PENDING", 300);

        resendInvitation(owner, quiet, id).andExpect(status().isOk());
    }

    // ---- cascade and history

    @Test
    void deletingTheTripDeletesItsSendEventsAndLeavesNoOrphans() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));
        backdateLastSend(id, 120);
        resendInvitation(owner, trip, id).andExpect(status().isOk());
        assertThat(sendRows(trip)).isEqualTo(2);

        deleteTrip(owner, trip).andExpect(status().isNoContent());

        assertThat(sendRows(trip)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitation_sends s LEFT JOIN trip_invitations i "
                + "ON i.id = s.invitation_id WHERE s.invitation_id = ? AND i.id IS NULL", Integer.class, id)).isZero();
    }

    @Test
    void revokingKeepsTheSendEventsOfTheInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));

        revokeInvitation(owner, trip, id).andExpect(status().isNoContent());

        assertThat(sendRows(id, "CREATE")).isEqualTo(1); // history preserved, still counts inside the window
    }
}
