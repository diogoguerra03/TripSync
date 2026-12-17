package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import tools.jackson.databind.JsonNode;

/**
 * B4: the owner invites by username, against real PostgreSQL. Each test uses its own owner, so the per-user
 * username throttle of one test cannot affect another.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
@ExtendWith(OutputCaptureExtension.class)
class TripUsernameInvitationApiTest extends TripInviteeTestSupport {

    @Autowired
    List<RequestMappingHandlerMapping> mappings;

    private static String uniqueUsername() {
        return "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
    }

    private static String usernameBody(String username) {
        return "{\"username\":" + JSON.writeValueAsString(username) + "}";
    }

    private void setUsername(UUID user, String username) {
        jdbc.update("UPDATE users SET username = ? WHERE id = ?", username, user);
    }

    /** An existing user with this username and a verified email unrelated to anything. */
    private UUID named(String username) {
        UUID user = insertUser("Bea");
        setUsername(user, username);
        emails.verified(user, uniqueEmail());
        return user;
    }

    private ResultActions inviteName(UUID owner, UUID trip, String username) throws Exception {
        return invite(owner, trip, usernameBody(username));
    }

    private Map<String, Object> stored(UUID invitation) {
        return jdbc.queryForMap("SELECT * FROM trip_invitations WHERE id = ?", invitation);
    }

    @Test
    void storesOnlyTheUserIdAndAnswersWithTheUsernameAndNoEmailOrId() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        UUID invitee = named(name);

        ResultActions created = inviteName(owner, trip, " @" + name.toUpperCase() + " ")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.inviteeType").value("USER"))
                .andExpect(jsonPath("$.inviteeUsername").value(name))
                .andExpect(jsonPath("$.status").value("PENDING"));
        UUID id = idOf(created);

        JsonNode body = json(created);
        assertThat(body.get("inviteeEmail").isNull()).isTrue();
        assertThat(body.propertyNames()).containsExactlyInAnyOrder("id", "tripId", "inviteeType", "inviteeEmail",
                "inviteeUsername", "status", "createdAt", "lastSentAt", "expiresAt");
        assertThat(bodyOf(created)).doesNotContain(invitee.toString()).doesNotContain("@example.com");
        assertThat(created.andReturn().getResponse().getHeader("Location")).endsWith(id.toString());

        Map<String, Object> row = stored(id);
        assertThat(row.get("invitee_user_id")).isEqualTo(invitee);
        assertThat(row.get("invitee_email")).isNull();
        assertThat(row.values()).extracting(String::valueOf).doesNotContain(name); // no username snapshot
        assertThat(sendRows(id, "CREATE")).isEqualTo(1);

        String list = bodyOf(listInvitations(owner, trip, "").andExpect(status().isOk()));
        assertThat(list).contains(name).doesNotContain(invitee.toString()).doesNotContain("@example.com");
    }

    @Test
    void anEmailBodyBehavesAsBefore() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String email = uniqueEmail();

        ResultActions created = invite(owner, trip, "{\"email\":\"" + email.toUpperCase() + "\",\"username\":null}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.inviteeType").value("EMAIL"))
                .andExpect(jsonPath("$.inviteeEmail").value(email));

        assertThat(json(created).get("inviteeUsername").isNull()).isTrue();
        assertThat(stored(idOf(created)).get("invitee_user_id")).isNull();
        UUID bea = invitee(email);
        accept(bea, idOf(created)).andExpect(status().isOk());
        assertThat(roleIn(trip, bea)).isEqualTo("MEMBER");
    }

    @Test
    void neitherBothAndMalformedAreBadRequestsThatWriteNothing() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        named(name);

        invite(owner, trip, "{}").andExpect(status().isBadRequest());
        invite(owner, trip, "{\"email\":\"a@b.co\",\"username\":\"" + name + "\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("username"));
        ResultActions malformed = inviteName(owner, trip, "bad name!")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("username"));

        assertThat(bodyOf(malformed)).doesNotContain("bad name");
        assertThat(invitationRows(trip)).isZero();
    }

    @Test
    void anUnknownUsernameIsAMinimal404AndNoPrefixOrPatternMatches() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        UUID invitee = named(name);
        jdbc.update("UPDATE users SET display_name = ? WHERE id = ?", name + "x", invitee);

        for (String miss : new String[] {name.substring(0, name.length() - 1), name + "x", uniqueUsername()}) {
            ResultActions result = inviteName(owner, trip, miss).andExpect(status().isNotFound());
            JsonNode body = json(result);
            assertThat(body.get("code").asString()).isEqualTo("user_not_found");
            assertThat(body.get("detail").asString()).isEqualTo("User not found.");
            assertThat(body.propertyNames()).isSubsetOf("type", "title", "status", "detail", "instance", "code");
            assertThat(bodyOf(result)).doesNotContain(miss).doesNotContain("@example.com");
        }
        assertThat(invitationRows(trip)).isZero();
        assertThat(sendRows(trip)).isZero();
    }

    @Test
    void onlyTheOwnerCanResolveAUsername() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID member = newMemberOf(trip);
        UUID stranger = insertUser();
        String name = uniqueUsername();
        named(name);

        for (String candidate : new String[] {name, uniqueUsername()}) {
            inviteName(member, trip, candidate).andExpect(status().isForbidden());
            inviteName(stranger, trip, candidate).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").doesNotExist());
        }
    }

    @Test
    void membersAndTheOwnerThemselvesAreAlreadyMembers() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String ownName = uniqueUsername();
        setUsername(owner, ownName);
        String memberName = uniqueUsername();
        addMember(trip, named(memberName));

        for (String name : new String[] {ownName, memberName}) {
            assertThat(codeOf(inviteName(owner, trip, name).andExpect(status().isConflict())))
                    .isEqualTo("already_member");
        }
        assertThat(invitationRows(trip)).isZero();
    }

    @Test
    void aSecondPendingOneIsADuplicateButATerminalOneIsNot() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        UUID invitee = named(name);
        UUID first = idOf(inviteName(owner, trip, name).andExpect(status().isCreated()));

        ResultActions duplicate = inviteName(owner, trip, "@" + name).andExpect(status().isConflict());
        assertThat(codeOf(duplicate)).isEqualTo("already_pending");
        assertThat(bodyOf(duplicate)).doesNotContain("email").doesNotContain(invitee.toString()).doesNotContain(name);

        decline(invitee, first).andExpect(status().is2xxSuccessful());
        UUID second = idOf(inviteName(owner, trip, name).andExpect(status().isCreated()));
        backdateToExpired(second);
        inviteName(owner, trip, name).andExpect(status().isCreated());
        assertThat(storedStatus(second)).isEqualTo("EXPIRED");
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(1);
    }

    @Test
    void anEmailAndAUsernameInvitationOfOnePersonAreNotDeDuplicated() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        UUID invitee = named(name);
        String storedEmail = jdbc.queryForObject("SELECT email FROM users WHERE id = ?", String.class, invitee);

        inviteEmail(owner, trip, storedEmail).andExpect(status().isCreated());
        inviteName(owner, trip, name).andExpect(status().isCreated()); // documented limitation

        assertThat(invitationRows(trip, "PENDING")).isEqualTo(2);
    }

    @Test
    void theInvitationFollowsTheUserNotTheNameThroughRenameAndReuse() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String oldName = uniqueUsername();
        UUID invitee = named(oldName);
        UUID id = idOf(inviteName(owner, trip, oldName).andExpect(status().isCreated()));

        String newName = uniqueUsername();
        setUsername(invitee, newName);
        UUID squatter = named(oldName);

        listInvitations(owner, trip, "").andExpect(jsonPath("$.items[0].inviteeUsername").value(newName));
        getMine(squatter, id).andExpect(status().isNotFound());
        accept(squatter, id).andExpect(status().isNotFound());
        decline(squatter, id).andExpect(status().isNotFound());
        assertThat(bodyOf(listMine(squatter))).doesNotContain(id.toString());

        getMine(invitee, id).andExpect(status().isOk());
        accept(invitee, id).andExpect(status().isOk());
        assertThat(roleIn(trip, invitee)).isEqualTo("MEMBER");
        assertThat(roleIn(trip, squatter)).isNull();
    }

    @Test
    void itCanBeResentAndRevoked() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        UUID invitee = named(name);
        UUID id = idOf(inviteName(owner, trip, name).andExpect(status().isCreated()));
        backdateLastSend(id, 3600);

        resendInvitation(owner, trip, id).andExpect(status().isOk());
        assertThat(sendRows(id, "RESEND")).isEqualTo(1);
        resendInvitation(owner, trip, id).andExpect(status().isTooManyRequests()); // the 60 s cooldown applies
        assertThat(sendRows(id, "RESEND")).isEqualTo(1);
        revokeInvitation(owner, trip, id).andExpect(status().isNoContent());
        accept(invitee, id).andExpect(status().isGone());
    }

    @Test
    void theTwentyPendingLimitCoversBothKinds() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        for (int i = 0; i < 19; i++) {
            seedPending(trip, owner, uniqueEmail());
        }
        String last = uniqueUsername();
        named(last);
        inviteName(owner, trip, last).andExpect(status().isCreated());
        String over = uniqueUsername();
        named(over);

        assertThat(codeOf(inviteName(owner, trip, over).andExpect(status().isTooManyRequests())))
                .isEqualTo("pending_limit_reached");
        assertThat(codeOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isTooManyRequests())))
                .isEqualTo("pending_limit_reached");
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(20);
    }

    @Test
    void theThirtySendsAnHourLimitAndTheMemberCapApply() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        for (int i = 0; i < 30; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 600);
        }
        String name = uniqueUsername();
        named(name);

        ResultActions limited = inviteName(owner, trip, name).andExpect(status().isTooManyRequests());
        assertThat(codeOf(limited)).isEqualTo("hourly_limit_reached");
        assertThat(limited.andReturn().getResponse().getHeader("Retry-After")).isNotNull();
        assertThat(sendRows(trip)).isEqualTo(30);

        UUID full = sqlTrip(owner, "2027-06-01");
        fillTripTo(full, 50);
        assertThat(codeOf(inviteName(owner, full, name).andExpect(status().isConflict()))).isEqualTo("trip_full");
    }

    @Test
    void usernameAttemptsAreThrottledPerUserAndEmailInvitationsAreNot() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        named(name);
        for (int i = 0; i < 5; i++) {
            inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()); // consume nothing
        }
        for (int i = 0; i < 19; i++) {
            inviteName(owner, trip, uniqueUsername()).andExpect(status().isNotFound());
        }
        inviteName(owner, trip, "!!").andExpect(status().isBadRequest()); // the 20th: invalid ones count

        ResultActions throttled = inviteName(owner, trip, name).andExpect(status().isTooManyRequests());

        assertThat(codeOf(throttled)).isEqualTo("username_throttled");
        assertThat(throttled.andReturn().getResponse().getHeader("Retry-After")).isNotNull();
        assertThat(bodyOf(throttled)).doesNotContain(name);
        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated());
        assertThat(invitationRows(trip)).isEqualTo(6);
    }

    @Test
    void concurrentInvitationsOfOneUserStoreExactlyOnePendingRow() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        named(name);
        List<Callable<ResultActions>> tasks = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            String sent = i % 2 == 0 ? name : " @" + name.toUpperCase();
            tasks.add(() -> inviteName(owner, trip, sent));
        }

        int created = 0;
        int duplicates = 0;
        for (ResultActions result : runTogether(tasks)) {
            if (statusOf(result) == 201) {
                created++;
            } else if (statusOf(result) == 409 && "already_pending".equals(codeOf(result))) {
                duplicates++;
            }
        }

        assertThat(created).isEqualTo(1);
        assertThat(duplicates).isEqualTo(11);
        assertThat(invitationRows(trip)).isEqualTo(1);
        assertThat(sendRows(trip)).isEqualTo(1);
    }

    @Test
    void concurrentInvitationsOfBothKindsStopAtThePendingLimit() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        for (int i = 0; i < 17; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "PENDING", 7200);
        }
        List<Callable<ResultActions>> tasks = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            String name = uniqueUsername();
            named(name);
            String email = uniqueEmail();
            tasks.add(() -> inviteName(owner, trip, name));
            tasks.add(() -> inviteEmail(owner, trip, email));
        }

        List<ResultActions> results = runTogether(tasks);

        assertThat(results).extracting(TripDbTestSupport::statusOf).containsOnly(201, 429);
        assertThat(results).filteredOn(r -> statusOf(r) == 201).hasSize(3);
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(20);
    }

    @Test
    void theSubmittedUsernameNeverReachesTheLogs(CapturedOutput output) throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        String name = uniqueUsername();
        named(name);
        String missing = uniqueUsername();
        String invalid = uniqueUsername() + "!";

        // Spring web DEBUG logging is where a body bound by Spring MVC would be printed.
        Logger web = (Logger) LoggerFactory.getLogger("org.springframework.web");
        Level before = web.getLevel();
        web.setLevel(Level.DEBUG);
        try {
            inviteName(owner, trip, name).andExpect(status().isCreated());
            inviteName(owner, trip, name).andExpect(status().isConflict());
            inviteName(owner, trip, missing).andExpect(status().isNotFound());
            inviteName(owner, trip, invalid).andExpect(status().isBadRequest());
        } finally {
            web.setLevel(before);
        }

        assertThat(output.getAll()).contains("Writing [InvitationResponse["); // DEBUG web logging was captured
        assertThat(output.getAll()).doesNotContain(name, missing, invalid.substring(0, invalid.length() - 1));
    }

    @Test
    void noEndpointLooksUsersUp() throws Exception {
        UUID owner = insertUser();
        String name = uniqueUsername();
        named(name);

        for (String path : new String[] {"/api/v1/users?username=" + name, "/api/v1/users/" + name,
            "/api/v1/usernames/" + name, "/api/v1/users/search?q=" + name.substring(0, 4)}) {
            mockMvc.perform(get(path).with(token(owner))).andExpect(status().is4xxClientError());
        }
        // The only mapping about usernames or a user collection acts on the caller's own account.
        List<String> patterns = mappings.stream()
                .flatMap(m -> m.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream())
                .filter(p -> p.contains("username") || p.contains("/users"))
                .toList();
        assertThat(patterns).containsOnly("/api/v1/me/username");
    }
}
