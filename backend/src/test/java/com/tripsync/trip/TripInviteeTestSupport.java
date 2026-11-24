package com.tripsync.trip;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/**
 * Helpers of the invitee-side DB tests. The Spring context uses a {@link ControllableEmailVerification} as the
 * primary EmailVerification (everything else is the real application), so the "Supabase verified" email of each
 * test user is chosen by the test. Subclasses import {@link ControllableEmailVerification.Config}.
 */
abstract class TripInviteeTestSupport extends TripInvitationTestSupport {

    @Autowired
    ControllableEmailVerification emails;

    @BeforeEach
    void resetEmailVerification() {
        emails.reset();
    }

    /**
     * A fresh user id whose verified email is {@code email}. No users row is created (accept provisions it from
     * the JWT, whose email claim is deliberately DIFFERENT from the verified one).
     */
    UUID invitee(String email) {
        UUID user = newUser();
        emails.verified(user, email);
        return user;
    }

    /** The owner invites {@code email} through the real API; returns the invitation id. */
    UUID inviteVia(UUID owner, UUID trip, String email) throws Exception {
        return idOf(inviteEmail(owner, trip, email).andExpect(status().isCreated()));
    }

    ResultActions listMine(UUID user) throws Exception {
        return mockMvc.perform(get("/api/v1/invitations").with(token(user)));
    }

    ResultActions getMine(UUID user, Object invitationId) throws Exception {
        return mockMvc.perform(get("/api/v1/invitations/" + invitationId).with(token(user)));
    }

    ResultActions accept(UUID user, Object invitationId) throws Exception {
        return mockMvc.perform(post("/api/v1/invitations/" + invitationId + "/accept").with(token(user)));
    }

    ResultActions decline(UUID user, Object invitationId) throws Exception {
        return mockMvc.perform(post("/api/v1/invitations/" + invitationId + "/decline").with(token(user)));
    }

    static JsonNode json(ResultActions result) throws Exception {
        return JSON.readTree(bodyOf(result));
    }

    /** The machine {@code code} of a problem body, or null. */
    static String codeOf(ResultActions result) throws Exception {
        JsonNode code = json(result).get("code");
        return code == null ? null : code.asString();
    }

    /** Adds plain members (new users) until the trip has {@code total} members. */
    void fillTripTo(UUID trip, int total) {
        for (int n = memberRows(trip); n < total; n++) {
            newMemberOf(trip);
        }
    }

    String acceptedBy(UUID invitationId) {
        return jdbc.queryForObject("SELECT CAST(accepted_by AS varchar) FROM trip_invitations WHERE id = ?", String.class,
                invitationId);
    }

    int usersRows(UUID user) {
        return jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, user);
    }

    String roleIn(UUID trip, UUID user) {
        return jdbc.queryForList("SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ?", String.class, trip, user)
                .stream().findFirst().orElse(null);
    }
}
