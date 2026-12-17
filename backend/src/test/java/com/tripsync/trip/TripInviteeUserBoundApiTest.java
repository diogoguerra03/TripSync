package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;
import tools.jackson.databind.JsonNode;

/**
 * B3: invitations bound to an immutable user id (invitee_user_id, no email) through the invitee and owner
 * endpoints, against real PostgreSQL. The rows are seeded by SQL (creation by username: TripUsernameInvitationApiTest).
 * The caller's verified email is deliberately unrelated to the invitation: only the user id matches.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripInviteeUserBoundApiTest extends TripInviteeTestSupport {

    /** An existing user (the invitation has a foreign key to it) with some verified email. */
    private UUID userWithVerifiedEmail() {
        UUID user = insertUser("Bea");
        emails.verified(user, uniqueEmail());
        return user;
    }

    private void setUsername(UUID user, String username) {
        jdbc.update("UPDATE users SET username = ? WHERE id = ?", username, user);
    }

    @Test
    void theListShowsMyUserBoundAndMyEmailInvitationsOnceEachAndNobodyElses() throws Exception {
        UUID owner = insertUser();
        String email = uniqueEmail();
        UUID me = insertUser();
        emails.verified(me, email);
        UUID byUser = seedUserInvitation(sqlTrip(owner, "2027-05-01"), owner, me, "PENDING", 60);
        UUID byEmail = seedInvitation(sqlTrip(owner, "2027-06-01"), owner, email, "PENDING", 120);
        seedUserInvitation(sqlTrip(owner, "2027-07-01"), owner, userWithVerifiedEmail(), "PENDING", 30);
        seedUserInvitation(sqlTrip(owner, "2027-08-01"), owner, me, "DECLINED", 30);
        UUID expired = seedUserInvitation(sqlTrip(owner, "2027-09-01"), owner, me, "PENDING", 30);
        backdateToExpired(expired);

        String body = bodyOf(listMine(me).andExpect(status().isOk()));

        assertThat(JSON.readTree(body).get("items")).hasSize(2);
        assertThat(body).contains(byUser.toString(), byEmail.toString());
        assertThat(body).doesNotContain(email).doesNotContain(me.toString());
    }

    @Test
    void anotherAccountSeesNothingAndGetsTheSameNotFoundEverywhere() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID target = userWithVerifiedEmail();
        UUID invitation = seedUserInvitation(trip, owner, target, "PENDING", 60);
        UUID stranger = userWithVerifiedEmail();

        assertThat(json(listMine(stranger).andExpect(status().isOk())).get("items")).isEmpty();
        String wrong = bodyOf(getMine(stranger, invitation).andExpect(status().isNotFound()));
        String unknown = bodyOf(getMine(stranger, UUID.randomUUID()).andExpect(status().isNotFound()));
        assertThat(JSON.readTree(wrong)).isEqualTo(JSON.readTree(unknown));
        accept(stranger, invitation).andExpect(status().isNotFound());
        decline(stranger, invitation).andExpect(status().isNotFound());
        assertThat(isMember(trip, stranger)).isFalse();
        assertThat(storedStatus(invitation)).isEqualTo("PENDING");
    }

    @Test
    void thePreviewWorksAndNeverShowsAnEmailOrAnId() throws Exception {
        UUID owner = insertUser("Olga");
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 60);

        String body = bodyOf(getMine(me, invitation).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING")));

        assertThat(body).doesNotContain("@").doesNotContain(me.toString()).doesNotContain(owner.toString());
    }

    @Test
    void acceptingAddsTheMemberOnceAndIsIdempotentForTheSameAccount() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 60);

        accept(me, invitation).andExpect(status().isOk()).andExpect(jsonPath("$.role").value("MEMBER"));

        assertThat(roleIn(trip, me)).isEqualTo("MEMBER");
        assertThat(acceptedBy(invitation)).isEqualTo(me.toString());
        accept(me, invitation).andExpect(status().isOk());
        assertThat(memberRows(trip)).isEqualTo(2);
        decline(me, invitation).andExpect(status().isGone());
    }

    @Test
    void decliningWorksAndAcceptingAfterwardsIsGone() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 60);

        decline(me, invitation).andExpect(status().is2xxSuccessful());

        assertThat(storedStatus(invitation)).isEqualTo("DECLINED");
        accept(me, invitation).andExpect(status().isGone());
        assertThat(isMember(trip, me)).isFalse();
    }

    @Test
    void anExistingMemberWhoAcceptsKeepsTheirRole() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        addMember(trip, me);
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 60);

        accept(me, invitation).andExpect(status().isOk()).andExpect(jsonPath("$.role").value("MEMBER"));

        assertThat(memberRows(trip)).isEqualTo(2);
    }

    @Test
    void theFiftyMemberCapStillApplies() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        fillTripTo(trip, 50);
        UUID me = userWithVerifiedEmail();
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 60);

        assertThat(codeOf(accept(me, invitation).andExpect(status().isConflict()))).isEqualTo("trip_full");

        assertThat(isMember(trip, me)).isFalse();
        assertThat(storedStatus(invitation)).isEqualTo("PENDING");
    }

    @Test
    void renamingTheUsernameChangesNothingAboutWhoMayAnswer() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        setUsername(me, "bea.old");
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 60);
        UUID squatter = userWithVerifiedEmail();

        setUsername(me, "bea.new");
        setUsername(squatter, "bea.old"); // the old name now belongs to somebody else

        accept(squatter, invitation).andExpect(status().isNotFound());
        accept(me, invitation).andExpect(status().isOk());
        assertThat(isMember(trip, me)).isTrue();
        assertThat(isMember(trip, squatter)).isFalse();
    }

    @Test
    void neitherTheStoredNorAVerifiedEmailAuthorizesAUserBoundInvitation() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        jdbc.update("UPDATE users SET email = 'moved@example.com' WHERE id = ?", me);
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 60);
        UUID other = insertUser();
        emails.verified(other, "moved@example.com");

        accept(other, invitation).andExpect(status().isNotFound());
        accept(me, invitation).andExpect(status().isOk());
    }

    @Test
    void anEmailInvitationStillWorksByVerifiedEmailOnly() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String email = uniqueEmail();
        UUID me = insertUser();
        emails.verified(me, email);
        UUID invitation = seedInvitation(trip, owner, email, "PENDING", 60);
        UUID other = userWithVerifiedEmail();

        accept(other, invitation).andExpect(status().isNotFound());
        accept(me, invitation).andExpect(status().isOk());
        assertThat(acceptedBy(invitation)).isEqualTo(me.toString());
    }

    @Test
    void theOwnerListShowsAUserBoundInvitationWithoutAnyEmail() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        setUsername(me, "bea.s");
        UUID byUser = seedUserInvitation(trip, owner, me, "PENDING", 60);
        UUID noName = userWithVerifiedEmail();
        UUID tripB = sqlTrip(owner, "2027-06-01");
        seedUserInvitation(tripB, owner, noName, "PENDING", 60);
        String email = uniqueEmail();
        UUID byEmail = seedInvitation(trip, owner, email, "PENDING", 90);

        JsonNode items = json(listInvitations(owner, trip, "").andExpect(status().isOk())).get("items");

        assertThat(items).hasSize(2);
        for (JsonNode item : items) {
            if (item.get("id").asString().equals(byUser.toString())) {
                assertThat(item.get("inviteeType").asString()).isEqualTo("USER");
                assertThat(item.get("inviteeEmail").isNull()).isTrue();
                assertThat(item.get("inviteeUsername").asString()).isEqualTo("bea.s");
            } else {
                assertThat(item.get("id").asString()).isEqualTo(byEmail.toString());
                assertThat(item.get("inviteeType").asString()).isEqualTo("EMAIL");
                assertThat(item.get("inviteeEmail").asString()).isEqualTo(email);
                assertThat(item.get("inviteeUsername").isNull()).isTrue();
            }
        }
        // a user without a username does not break the owner list either
        JsonNode other = json(listInvitations(owner, tripB, "").andExpect(status().isOk())).get("items");
        assertThat(other.get(0).get("inviteeType").asString()).isEqualTo("USER");
        assertThat(other.get(0).get("inviteeUsername").isNull()).isTrue();
    }

    @Test
    void anOwnerCanResendAndRevokeAUserBoundInvitationWithoutSeeingTheAccountEmail() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID me = userWithVerifiedEmail();
        UUID invitation = seedUserInvitation(trip, owner, me, "PENDING", 3600);

        // Phase 13: a user-bound invitation can be resent (the email, when enabled, goes to the account's own address,
        // which no response shows). Cooldown and hourly limits apply exactly as for an email invitation.
        String resent = resendInvitation(owner, trip, invitation).andExpect(status().isOk()).andReturn().getResponse()
                .getContentAsString();
        assertThat(resent).doesNotContain("@example.com").contains("\"inviteeType\":\"USER\"");
        assertThat(sendRows(invitation, "RESEND")).isEqualTo(1);

        revokeInvitation(owner, trip, invitation).andExpect(status().is2xxSuccessful());
        assertThat(storedStatus(invitation)).isEqualTo("REVOKED");
        accept(me, invitation).andExpect(status().isGone());
    }

    @Test
    void anEmailOrAClientSuppliedUserIdNeverCreatesAUserBoundInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID target = userWithVerifiedEmail();

        UUID viaEmail = inviteVia(owner, trip, uniqueEmail());
        assertThat(jdbc.queryForObject("SELECT invitee_user_id IS NULL AND invitee_email IS NOT NULL FROM "
                + "trip_invitations WHERE id = ?", Boolean.class, viaEmail)).isTrue();

        invite(owner, trip, "{\"inviteeUserId\":\"" + target + "\"}").andExpect(status().is4xxClientError());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE invitee_user_id IS NOT NULL "
                + "AND trip_id = ?", Integer.class, trip)).isZero();
    }
}
