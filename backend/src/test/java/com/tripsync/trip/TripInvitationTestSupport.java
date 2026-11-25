package com.tripsync.trip;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

/**
 * Helpers of the invitation DB tests. They live in the trip test package because they share
 * {@link TripDbTestSupport} (package-private) and the Spring context of the other trip tests; they only use the
 * public HTTP API and SQL. Cleanup of invitations is in {@link TripDbTestSupport}.
 */
abstract class TripInvitationTestSupport extends TripDbTestSupport {

    static String emailBody(String email) {
        return "{\"email\":" + JSON.writeValueAsString(email) + "}";
    }

    static String uniqueEmail() {
        return "invitee-" + UUID.randomUUID() + "@example.com";
    }

    ResultActions invite(UUID user, Object tripId, String json) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + tripId + "/invitations").with(token(user))
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    ResultActions inviteEmail(UUID user, Object tripId, String email) throws Exception {
        return invite(user, tripId, emailBody(email));
    }

    ResultActions listInvitations(UUID user, Object tripId, String query) throws Exception {
        return mockMvc.perform(get("/api/v1/trips/" + tripId + "/invitations" + query).with(token(user)));
    }

    ResultActions revokeInvitation(UUID user, Object tripId, Object invitationId) throws Exception {
        return mockMvc.perform(delete("/api/v1/trips/" + tripId + "/invitations/" + invitationId).with(token(user)));
    }

    ResultActions resendInvitation(UUID user, Object tripId, Object invitationId) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + tripId + "/invitations/" + invitationId + "/resend")
                .with(token(user)));
    }

    /** Adds a RESEND event {@code secondsAgo} seconds ago to an invitation (does not touch last_sent_at). */
    void seedResendEvent(UUID tripId, UUID invitationId, long secondsAgo) {
        jdbc.update("INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind) "
                + "VALUES (?, ?, now() - make_interval(secs => ?), 'RESEND')", tripId, invitationId, (double) secondsAgo);
    }

    /**
     * Moves the invitation's last send (and its send events: all of them) to {@code secondsAgo} seconds ago,
     * keeping every CHECK satisfied (created_at moves too, expires_at stays in the future).
     */
    void backdateLastSend(UUID invitationId, long secondsAgo) {
        jdbc.update("UPDATE trip_invitations SET created_at = now() - make_interval(secs => ?), "
                + "last_sent_at = now() - make_interval(secs => ?) WHERE id = ?",
                (double) secondsAgo, (double) secondsAgo, invitationId);
        jdbc.update("UPDATE trip_invitation_sends SET sent_at = now() - make_interval(secs => ?) WHERE invitation_id = ?",
                (double) secondsAgo, invitationId);
    }

    int sendRows(UUID tripId) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_invitation_sends WHERE trip_id = ?", Integer.class, tripId);
    }

    int sendRows(UUID invitationId, String kind) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_invitation_sends WHERE invitation_id = ? AND kind = ?",
                Integer.class, invitationId, kind);
    }

    /**
     * Inserts an invitation directly. Sent {@code sentSecondsAgo} seconds ago (created_at = last_sent_at), valid
     * for 7 days from then (so a send older than 7 days is already expired); non-PENDING rows are responded to at
     * their creation instant (ACCEPTED ones by the inviter, any existing user will do).
     */
    UUID seedInvitation(UUID tripId, UUID inviter, String email, String status, long sentSecondsAgo) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO trip_invitations (id, trip_id, invitee_email, invited_by, status, created_at, last_sent_at,
                    expires_at, responded_at, accepted_by)
                SELECT ?, ?, ?, ?, ?, t, t, t + interval '7 days', CASE WHEN ? = 'PENDING' THEN NULL ELSE t END,
                    CASE WHEN ? = 'ACCEPTED' THEN CAST(? AS uuid) ELSE NULL END
                FROM (SELECT now() - make_interval(secs => ?) AS t) x
                """, id, tripId, email, inviter, status, status, status, inviter.toString(), (double) sentSecondsAgo);
        // The hourly limit counts send EVENTS (V5): every seeded invitation also has its CREATE event, at the same
        // instant, so "N invitations sent X seconds ago" still means "N sends in the window".
        jdbc.update("INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind) "
                + "SELECT trip_id, id, created_at, 'CREATE' FROM trip_invitations WHERE id = ?", id);
        return id;
    }

    /** A user-bound invitation (invitee_user_id, no email), inserted directly: no API creates one before B4. */
    UUID seedUserInvitation(UUID tripId, UUID inviter, UUID inviteeUserId, String status, long sentSecondsAgo) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO trip_invitations (id, trip_id, invitee_user_id, invited_by, status, created_at, last_sent_at,
                    expires_at, responded_at, accepted_by)
                SELECT ?, ?, ?, ?, ?, t, t, t + interval '7 days', CASE WHEN ? = 'PENDING' THEN NULL ELSE t END,
                    CASE WHEN ? = 'ACCEPTED' THEN CAST(? AS uuid) ELSE NULL END
                FROM (SELECT now() - make_interval(secs => ?) AS t) x
                """, id, tripId, inviteeUserId, inviter, status, status, status, inviteeUserId.toString(),
                (double) sentSecondsAgo);
        jdbc.update("INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind) "
                + "SELECT trip_id, id, created_at, 'CREATE' FROM trip_invitations WHERE id = ?", id);
        return id;
    }

    UUID seedPending(UUID tripId, UUID inviter, String email) {
        return seedInvitation(tripId, inviter, email, "PENDING", 60);
    }

    /** Makes the invitation expired (as the clock would) keeping every CHECK satisfied. */
    void backdateToExpired(UUID invitationId) {
        jdbc.update("UPDATE trip_invitations SET created_at = now() - interval '8 days', "
                + "last_sent_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE id = ?", invitationId);
    }

    int invitationRows(UUID tripId) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ?", Integer.class, tripId);
    }

    int invitationRows(UUID tripId, String status) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ? AND status = ?",
                Integer.class, tripId, status);
    }

    String storedStatus(UUID invitationId) {
        return jdbc.queryForObject("SELECT status FROM trip_invitations WHERE id = ?", String.class, invitationId);
    }

    static UUID idOf(ResultActions created) throws Exception {
        return UUID.fromString(JSON.readTree(created.andReturn().getResponse().getContentAsString()).get("id").asString());
    }

    /** The ids of the items of a list response, in order. */
    static java.util.List<UUID> ids(String listJson) {
        java.util.List<UUID> ids = new java.util.ArrayList<>();
        for (tools.jackson.databind.JsonNode item : JSON.readTree(listJson).get("items")) {
            ids.add(UUID.fromString(item.get("id").asString()));
        }
        return ids;
    }

    static <T> T uncheck(java.util.concurrent.Callable<T> call) {
        try {
            return call.call();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String bodyOf(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString();
    }
}
