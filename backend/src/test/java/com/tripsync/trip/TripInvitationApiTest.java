package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.LoggerContext;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import tools.jackson.databind.JsonNode;

/**
 * Owner-managed invitations end to end against real PostgreSQL: the real security chain with fake JWTs, the real
 * services and SQL. Rows are seeded with SQL where the API cannot (history, backdating, members).
 */
@TripDbTest
@ExtendWith(OutputCaptureExtension.class)
class TripInvitationApiTest extends TripInvitationTestSupport {

    private final List<String> loggerNames = List.of("ROOT", "org.springframework.jdbc.core", "org.hibernate.orm.jdbc.bind");
    private final List<Level> previousLevels = new ArrayList<>();

    @BeforeEach
    void verboseLogging() {
        LoggerContext context = (LoggerContext) LoggerFactory.getILoggerFactory();
        for (String name : loggerNames) {
            previousLevels.add(context.getLogger(name).getLevel());
        }
        context.getLogger("ROOT").setLevel(Level.DEBUG);
        context.getLogger("org.springframework.jdbc.core").setLevel(Level.DEBUG); // statements, not values (TRACE logs binds)
        context.getLogger("org.hibernate.orm.jdbc.bind").setLevel(Level.DEBUG);
    }

    @AfterEach
    void restoreLogging() {
        LoggerContext context = (LoggerContext) LoggerFactory.getILoggerFactory();
        for (int i = 0; i < loggerNames.size(); i++) {
            context.getLogger(loggerNames.get(i)).setLevel(previousLevels.get(i));
        }
        previousLevels.clear();
    }

    private UUID ownerWithTrip(UUID[] tripOut) throws Exception {
        UUID owner = newUser();
        tripOut[0] = createdTrip(owner);
        return owner;
    }

    // ---- create

    @Test
    void createStoresAPendingInvitationForSevenDaysInvitedByTheCallerAndReturns201WithLocation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();

        var result = inviteEmail(owner, trip, email).andExpect(status().isCreated())
                .andExpect(jsonPath("$.tripId").value(trip.toString()))
                .andExpect(jsonPath("$.inviteeEmail").value(email))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.invitedBy").doesNotExist())
                .andExpect(jsonPath("$.token").doesNotExist());
        UUID id = idOf(result);
        result.andExpect(header().string("Location", "/api/v1/trips/" + trip + "/invitations/" + id));

        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM trip_invitations WHERE id = ?", id);
        assertThat(row).containsEntry("status", "PENDING").containsEntry("invitee_email", email)
                .containsEntry("invited_by", owner).containsEntry("trip_id", trip);
        assertThat(row.get("responded_at")).isNull();
        assertThat(row.get("accepted_by")).isNull();
        assertThat(jdbc.queryForObject("SELECT created_at = last_sent_at AND expires_at = created_at + interval '7 days' "
                + "FROM trip_invitations WHERE id = ?", Boolean.class, id)).isTrue();
        JsonNode json = JSON.readTree(bodyOf(result));
        Instant expires = Instant.parse(json.get("expiresAt").asString());
        Instant created = Instant.parse(json.get("createdAt").asString());
        assertThat(java.time.Duration.between(created, expires)).isEqualTo(java.time.Duration.ofDays(7));
        assertThat(json.get("lastSentAt").asString()).isEqualTo(json.get("createdAt").asString());
        assertThat(Math.abs(java.time.Duration.between(Instant.now(), created).toMinutes())).isLessThan(5);
    }

    @Test
    void theEmailIsStoredNormalizedAndBodyFieldsOtherThanEmailAreIgnored() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID victim = insertUser();
        String local = "jose-" + UUID.randomUUID();

        UUID id = idOf(invite(owner, trip, "{\"email\":\"  " + local + "\\u0301@Example.COM \",\"invitedBy\":\"" + victim
                + "\",\"ownerId\":\"" + victim + "\",\"status\":\"ACCEPTED\",\"tripId\":\"" + UUID.randomUUID()
                + "\",\"expiresAt\":\"2099-01-01T00:00:00Z\",\"id\":\"" + UUID.randomUUID() + "\"}")
                .andExpect(status().isCreated()));

        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM trip_invitations WHERE id = ?", id);
        assertThat(row.get("invitee_email")).isEqualTo(
                java.text.Normalizer.normalize(local + "\u0301", java.text.Normalizer.Form.NFC) + "@example.com");
        assertThat(java.text.Normalizer.isNormalized((String) row.get("invitee_email"), java.text.Normalizer.Form.NFC)).isTrue();
        assertThat(row).containsEntry("invited_by", owner).containsEntry("status", "PENDING").containsEntry("trip_id", trip);
        assertThat(row.get("accepted_by")).isNull();
    }

    @Test
    void emailsThatDifferOnlyByCaseAndSpacesAreTheSameInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();

        inviteEmail(owner, trip, email).andExpect(status().isCreated());
        inviteEmail(owner, trip, " " + email.toUpperCase() + " ").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("already_pending"));
        assertThat(invitationRows(trip)).isEqualTo(1);
    }

    @Test
    void theResponseIsTheSameForAnEmailWithAnAccountAndOneWithout() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID registered = insertUser();
        String known = registered + "@example.com";
        String unknown = uniqueEmail();

        String a = bodyOf(inviteEmail(owner, trip, known).andExpect(status().isCreated()));
        String b = bodyOf(inviteEmail(owner, trip, unknown).andExpect(status().isCreated()));

        JsonNode ja = JSON.readTree(a);
        JsonNode jb = JSON.readTree(b);
        assertThat(ja.propertyNames()).containsExactlyInAnyOrderElementsOf(jb.propertyNames().stream().toList());
        assertThat(ja.get("status")).isEqualTo(jb.get("status"));
        assertThat(java.time.Duration.between(Instant.parse(ja.get("createdAt").asString()),
                Instant.parse(ja.get("expiresAt").asString())))
                .isEqualTo(java.time.Duration.between(Instant.parse(jb.get("createdAt").asString()),
                        Instant.parse(jb.get("expiresAt").asString())));
        assertThat(isMember(trip, registered)).isFalse(); // inviting never adds a member
    }

    @Test
    void anEmailOfAMemberOfThisTripIsAlreadyMemberIncludingTheOwnerAndWhateverTheCaseOrSpacingOfTheStoredEmail() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        jdbc.update("UPDATE users SET email = ? WHERE id = ?", " Mixed.Case-" + member + "@Example.COM ", member);

        inviteEmail(owner, trip, "mixed.case-" + member + "@example.com").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("already_member"))
                .andExpect(content().string(not(containsString(member.toString()))));
        inviteEmail(owner, trip, owner + "@example.com").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("already_member"));
        // a member of ANOTHER trip is not a member of this one
        UUID otherOwner = newUser();
        UUID otherTrip = createdTrip(otherOwner);
        inviteEmail(otherOwner, otherTrip, "mixed.case-" + member + "@example.com").andExpect(status().isCreated());
        assertThat(invitationRows(trip)).isZero();
    }

    @Test
    void aMemberRemovedFromTheTripCanBeInvitedAgainAndRemovalDoesNotTouchInvitations() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        UUID pending = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));

        removeMember(owner, trip, member).andExpect(status().isNoContent());

        assertThat(storedStatus(pending)).isEqualTo("PENDING");
        inviteEmail(owner, trip, member + "@example.com").andExpect(status().isCreated());
    }

    @Test
    void aTripWithFiftyMembersIsFullAndWithFortyNineIsNot() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 48; i++) {
            newMemberOf(trip);
        }
        assertThat(memberRows(trip)).isEqualTo(49);
        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated());

        newMemberOf(trip);
        assertThat(memberRows(trip)).isEqualTo(50);
        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("trip_full"));
        assertThat(invitationRows(trip)).isEqualTo(1);
    }

    @Test
    void thePendingLimitIs20AndAnExpiredPendingDoesNotCount() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID first = null;
        for (int i = 0; i < 19; i++) {
            UUID id = seedPending(trip, owner, uniqueEmail());
            first = first == null ? id : first;
        }
        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()); // the 20th
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(20);

        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isTooManyRequests())
                .andExpect(header().doesNotExist("Retry-After"))
                .andExpect(jsonPath("$.code").value("pending_limit_reached"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        assertThat(invitationRows(trip)).isEqualTo(20);

        backdateToExpired(first); // an expired one frees a slot
        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated());
        assertThat(storedStatus(first)).isEqualTo("EXPIRED");
    }

    @Test
    void aDuplicateIsReportedAsDuplicateEvenAtThePendingLimit() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String dup = uniqueEmail();
        seedPending(trip, owner, dup);
        for (int i = 0; i < 19; i++) {
            seedPending(trip, owner, uniqueEmail());
        }
        inviteEmail(owner, trip, dup).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("already_pending"));
    }

    @Test
    void theHourlyLimitIs30SendsAnyStatusWithRetryAfterAndOlderSendsDoNotCount() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        // 40 sends older than an hour: never counted
        for (int i = 0; i < 40; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 3601 + i);
        }
        // 29 in the window, of every terminal kind (none of them PENDING, so the pending limit is not involved);
        // the oldest was sent 59.5 minutes ago and leaves the window in about 30 seconds
        String[] kinds = {"REVOKED", "EXPIRED", "DECLINED", "ACCEPTED"};
        seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 3570);
        for (int i = 1; i < 29; i++) {
            seedInvitation(trip, owner, uniqueEmail(), kinds[i % kinds.length], 600);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ? "
                + "AND last_sent_at > now() - interval '1 hour'", Integer.class, trip)).isEqualTo(29);

        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()); // the 30th

        var limited = inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("hourly_limit_reached"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        long retryAfter = Long.parseLong(limited.andReturn().getResponse().getHeader("Retry-After"));
        assertThat(retryAfter).isBetween(1L, 31L);
        assertThat(invitationRows(trip)).isEqualTo(40 + 30);
    }

    @Test
    void thePendingLimitComesBeforeTheHourlyLimit() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (int i = 0; i < 20; i++) {
            seedPending(trip, owner, uniqueEmail());
        }
        for (int i = 0; i < 20; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 120);
        }
        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("pending_limit_reached"));
    }

    // ---- expiry

    @Test
    void anExpiredPendingInvitationIsFlippedLazilyOnCreateWhichFreesTheEmailForANewInvitation() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID old = idOf(inviteEmail(owner, trip, email).andExpect(status().isCreated()));
        inviteEmail(owner, trip, email).andExpect(status().isConflict());
        backdateToExpired(old);

        UUID fresh = idOf(inviteEmail(owner, trip, email).andExpect(status().isCreated()));

        assertThat(fresh).isNotEqualTo(old);
        assertThat(storedStatus(old)).isEqualTo("EXPIRED");
        assertThat(jdbc.queryForObject("SELECT responded_at = expires_at FROM trip_invitations WHERE id = ?", Boolean.class, old))
                .isTrue();
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(1);
    }

    @Test
    void listHidesExpiredInPendingModeAndShowsThemAsExpiredInAllModeWithoutWriting() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID live = seedPending(trip, owner, uniqueEmail());
        UUID expired = seedPending(trip, owner, uniqueEmail());
        backdateToExpired(expired);
        UUID revoked = seedInvitation(trip, owner, uniqueEmail(), "REVOKED", 30);

        String pending = bodyOf(listInvitations(owner, trip, "").andExpect(status().isOk()));
        assertThat(ids(pending)).containsExactly(live);
        assertThat(bodyOf(listInvitations(owner, trip, "?status=PENDING"))).isEqualTo(pending);

        JsonNode all = JSON.readTree(bodyOf(listInvitations(owner, trip, "?status=ALL").andExpect(status().isOk())));
        assertThat(all.get("items")).hasSize(3);
        Map<UUID, String> statuses = new java.util.HashMap<>();
        for (JsonNode n : all.get("items")) {
            statuses.put(UUID.fromString(n.get("id").asString()), n.get("status").asString());
        }
        assertThat(statuses).containsEntry(live, "PENDING").containsEntry(expired, "EXPIRED").containsEntry(revoked, "REVOKED");
        assertThat(storedStatus(expired)).isEqualTo("PENDING"); // reads never write
    }

    @Test
    void revokingAnEffectivelyExpiredInvitationIs409() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID id = seedPending(trip, owner, uniqueEmail());
        backdateToExpired(id);

        revokeInvitation(owner, trip, id).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("invitation_not_pending"));
        assertThat(storedStatus(id)).isNotEqualTo("REVOKED");
    }

    // ---- list

    @Test
    void listIsNewestFirstWithAHundredCapAndStrictStatusValues() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID older = seedInvitation(trip, owner, uniqueEmail(), "DECLINED", 5000);
        UUID newer = seedInvitation(trip, owner, uniqueEmail(), "DECLINED", 100);
        assertThat(ids(bodyOf(listInvitations(owner, trip, "?status=ALL")))).containsExactly(newer, older);

        for (int i = 0; i < 105; i++) {
            seedInvitation(trip, owner, uniqueEmail(), "DECLINED", 200 + i);
        }
        assertThat(JSON.readTree(bodyOf(listInvitations(owner, trip, "?status=ALL"))).get("items")).hasSize(100);

        for (String bad : new String[] {"?status=all", "?status=Pending", "?status=", "?status=EXPIRED", "?status=PENDING&status=ALL",
                "?status=%27%3B--"}) {
            listInvitations(owner, trip, bad).andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.errors[0].field").value("status"))
                    .andExpect(content().string(not(containsString("Pending"))))
                    .andExpect(content().string(not(containsString("--"))));
        }
    }

    @Test
    void anInviteeEmailIsShownOnlyToTheOwnerOfTheTripItBelongsTo() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        inviteEmail(owner, trip, email).andExpect(status().isCreated());
        UUID other = newUser();
        UUID otherTrip = createdTrip(other);

        listInvitations(other, otherTrip, "?status=ALL").andExpect(status().isOk())
                .andExpect(content().string(not(containsString(email))));
        listInvitations(other, trip, "?status=ALL").andExpect(status().isNotFound())
                .andExpect(content().string(not(containsString(email))));
    }

    // ---- revoke

    @Test
    void revokeMarksTheInvitationRevokedFreesTheEmailIsIdempotentAndDoesNotChangeMembership() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        String email = uniqueEmail();
        UUID id = idOf(inviteEmail(owner, trip, email).andExpect(status().isCreated()));

        revokeInvitation(owner, trip, id).andExpect(status().isNoContent()).andExpect(content().string(""));
        assertThat(storedStatus(id)).isEqualTo("REVOKED");
        assertThat(jdbc.queryForObject("SELECT responded_at >= created_at FROM trip_invitations WHERE id = ?", Boolean.class, id))
                .isTrue();
        revokeInvitation(owner, trip, id).andExpect(status().isNoContent()); // repeated: still 204
        assertThat(memberRows(trip)).isEqualTo(2);
        assertThat(isMember(trip, member)).isTrue();

        inviteEmail(owner, trip, email).andExpect(status().isCreated()); // the slot is free again
        listInvitations(owner, trip, "?status=ALL").andExpect(jsonPath("$.items.length()").value(2));
    }

    @Test
    void revokeOfAnAcceptedDeclinedOrExpiredInvitationIs409AndChangesNothing() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (String status : new String[] {"ACCEPTED", "DECLINED", "EXPIRED"}) {
            UUID id = seedInvitation(trip, owner, uniqueEmail(), status, 60);
            revokeInvitation(owner, trip, id).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("invitation_not_pending"))
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
            assertThat(storedStatus(id)).isEqualTo(status);
        }
    }

    @Test
    void revokeOfAnUnknownInvitationIs404() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        revokeInvitation(owner, trip, UUID.randomUUID()).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Invitation not found."));
    }

    // ---- authorization

    @Test
    void aNonMemberGetsTheSame404AsForAMissingTripOnEveryEndpointAndAMemberGets403() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID invitation = seedPending(trip, owner, uniqueEmail());
        UUID member = newMemberOf(trip);
        UUID stranger = insertUser();
        UUID missingTrip = UUID.randomUUID();
        String goodBody = emailBody(uniqueEmail());

        for (var call : List.<java.util.function.BiFunction<UUID, UUID, org.springframework.test.web.servlet.ResultActions>>of(
                (u, t) -> uncheck(() -> invite(u, t, goodBody)),
                (u, t) -> uncheck(() -> listInvitations(u, t, "")),
                (u, t) -> uncheck(() -> revokeInvitation(u, t, invitation)))) {
            String outsider = bodyOf(call.apply(stranger, trip).andExpect(status().isNotFound()));
            String nonexistent = bodyOf(call.apply(stranger, missingTrip).andExpect(status().isNotFound()));
            assertThat(outsider).isEqualTo(nonexistent);
            assertThat(JSON.readTree(outsider).get("detail").asString()).isEqualTo("Trip not found.");
            call.apply(member, trip).andExpect(status().isForbidden())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        }
        assertThat(invitationRows(trip)).isEqualTo(1);
        assertThat(storedStatus(invitation)).isEqualTo("PENDING");
    }

    @Test
    void ambiguousBodiesAreAGeneric400ForTheOwnerOnlyAndStoreNothing() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        UUID stranger = insertUser();
        String ok = "alice@example.com";

        for (String body : new String[] {"{\"email\":\"" + ok + "\"} garbage", "{\"email\":\"" + ok + "\"}{\"x\":1}",
                "{\"email\":\"" + ok + "\",\"email\":\"bob@example.com\"}"}) {
            invite(stranger, trip, body).andExpect(status().isNotFound());
            invite(member, trip, body).andExpect(status().isForbidden());
            invite(owner, trip, body).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Malformed request body."))
                    .andExpect(content().string(not(containsString("alice"))))
                    .andExpect(content().string(not(containsString("bob"))));
        }
        invite(owner, trip, "{\"email\":\"" + ok + "\",\"invitedBy\":\"x\",\"status\":\"ACCEPTED\"}")
                .andExpect(status().isCreated());
        assertThat(invitationRows(trip)).isEqualTo(1);
    }

    @Test
    void authorizationIsDecidedBeforeTheBodyOrTheQueryIsValidated() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        UUID stranger = insertUser();

        for (String garbage : new String[] {"not json", "{\"email\":5}", "{}", "[]", "{\"email\":\"@@\"}", "{\"email\":null}", ""}) {
            invite(stranger, trip, garbage).andExpect(status().isNotFound());
            invite(member, trip, garbage).andExpect(status().isForbidden());
            invite(owner, trip, garbage).andExpect(status().isBadRequest());
        }
        listInvitations(stranger, trip, "?status=nonsense").andExpect(status().isNotFound());
        listInvitations(member, trip, "?status=nonsense").andExpect(status().isForbidden());
        listInvitations(owner, trip, "?status=nonsense").andExpect(status().isBadRequest());
        assertThat(invitationRows(trip)).isZero();
    }

    @Test
    void anInvitationOfAnotherTripCannotBeRevokedThroughATripTheCallerOwns() throws Exception {
        UUID owner = newUser();
        UUID myTrip = createdTrip(owner);
        UUID victim = newUser();
        UUID victimTrip = createdTrip(victim);
        UUID foreign = seedPending(victimTrip, victim, uniqueEmail());
        UUID mineToo = seedPending(createdTrip(owner), owner, uniqueEmail()); // same owner, other trip

        revokeInvitation(owner, myTrip, foreign).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Invitation not found."));
        revokeInvitation(owner, myTrip, mineToo).andExpect(status().isNotFound());
        revokeInvitation(victim, myTrip, foreign).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Trip not found."));
        assertThat(storedStatus(foreign)).isEqualTo("PENDING");
        assertThat(storedStatus(mineToo)).isEqualTo("PENDING");
    }

    @Test
    void badIdsAre400AndNoTokenIs401() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (String bad : new String[] {"nope", "3-3-3-3-3", "33333333-3333-3333-3333-33333333333g"}) {
            invite(owner, bad, "{}").andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Invalid trip id."));
            listInvitations(owner, bad, "").andExpect(status().isBadRequest());
            revokeInvitation(owner, bad, UUID.randomUUID()).andExpect(status().isBadRequest());
            revokeInvitation(owner, trip, bad).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Invalid invitation id."))
                    .andExpect(content().string(not(containsString(bad))));
        }
        mockMvc.perform(post("/api/v1/trips/" + trip + "/invitations").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/trips/" + trip + "/invitations")).andExpect(status().isUnauthorized());
        mockMvc.perform(delete("/api/v1/trips/" + trip + "/invitations/" + UUID.randomUUID())).andExpect(status().isUnauthorized());
    }

    @Test
    void aDeletedTripHasNoInvitationsLeftAndAnswers404() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));

        deleteTrip(owner, trip).andExpect(status().isNoContent());

        assertThat(invitationRows(trip)).isZero();
        inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isNotFound());
        listInvitations(owner, trip, "").andExpect(status().isNotFound());
        revokeInvitation(owner, trip, id).andExpect(status().isNotFound());
    }

    // ---- validation

    @Test
    void invalidBodiesAre400WithAnEmailErrorAndNeverEchoTheInputOrStoreAnything() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String marker = "leak" + UUID.randomUUID().toString().replace("-", "");
        String[] bodies = {
                "", "not json", "[]", "\"" + marker + "@x.com\"", "{", "{}", "{\"email\":null}", "{\"email\":\"\"}", "{\"email\":\"   \"}",
                "{\"email\":5}", "{\"email\":true}", "{\"email\":[\"" + marker + "@x.com\"]}", "{\"email\":{\"" + marker + "\":1}}",
                emailBody(marker), emailBody(marker + "@"), emailBody("@" + marker), emailBody(marker + "@@x.com"),
                emailBody(marker + " @x.com"), emailBody(marker + "\u00a0@x.com"), emailBody(marker + "\u200b@x.com"),
                emailBody(marker + "\uff20x.com"), emailBody(marker + "\u0000@x.com"), emailBody(marker + "\u202e@x.com"),
                emailBody(marker + "@" + "d".repeat(400) + ".com"), emailBody("a".repeat(9000) + marker + "@x.com"),
                "{\"email\":\"" + marker + "@x.com\"", "{\"email\":\"" + marker + "@x.com\",}",
        };
        for (String body : bodies) {
            invite(owner, trip, body).andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(content().string(not(containsString(marker))))
                    .andExpect(content().string(not(containsString("Exception"))));
        }
        invite(owner, trip, "{\"email\":5}").andExpect(jsonPath("$.errors[0].field").value("email"))
                .andExpect(jsonPath("$.errors[0].message").value("must be a string"));
        invite(owner, trip, "{\"email\":null}").andExpect(jsonPath("$.errors[0].field").value("email"));
        invite(owner, trip, emailBody("a@" + "d".repeat(400))).andExpect(jsonPath("$.errors[0].message").value("must be at most 320 characters"));
        assertThat(invitationRows(trip)).isZero();
    }

    @Test
    void lookAlikeAddressesAreStoredAsDistinctInvitations() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String ascii = "alice-" + UUID.randomUUID() + "@example.com";
        String cyrillic = "\u0430" + ascii.substring(1); // Cyrillic a
        inviteEmail(owner, trip, ascii).andExpect(status().isCreated());
        inviteEmail(owner, trip, cyrillic).andExpect(status().isCreated());
        assertThat(invitationRows(trip, "PENDING")).isEqualTo(2);
    }

    // ---- privacy

    @Test
    void theInviteeEmailNeverAppearsInTheLogsOnSuccessOrFailurePaths(CapturedOutput output) throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID member = newMemberOf(trip);
        String marker = "privacy" + UUID.randomUUID().toString().replace("-", "");
        String ok = marker + "-ok@example.com";
        String dup = marker + "-dup@example.com";
        String bad = marker + "-bad@@example.com";
        String memberEmail = member + "@example.com";

        UUID id = idOf(inviteEmail(owner, trip, ok).andExpect(status().isCreated()));
        inviteEmail(owner, trip, ok).andExpect(status().isConflict());
        inviteEmail(owner, trip, bad).andExpect(status().isBadRequest());
        inviteEmail(owner, trip, memberEmail).andExpect(status().isConflict());
        invite(owner, trip, "{\"email\":\"" + marker + "-x\", \"junk\"").andExpect(status().isBadRequest());
        inviteEmail(member, trip, dup).andExpect(status().isForbidden());
        inviteEmail(insertUser(), trip, dup).andExpect(status().isNotFound());
        for (int i = 0; i < 19; i++) {
            seedPending(trip, owner, marker + "-p" + i + "@example.com");
        }
        inviteEmail(owner, trip, dup).andExpect(status().isTooManyRequests());
        listInvitations(owner, trip, "?status=ALL").andExpect(status().isOk());
        revokeInvitation(owner, trip, id).andExpect(status().isNoContent());
        revokeInvitation(owner, trip, id).andExpect(status().isNoContent());
        revokeInvitation(owner, trip, UUID.randomUUID()).andExpect(status().isNotFound());

        // resend: every outcome (conflict, cooldown, success, 403, 404) leaves no email in the DEBUG logs either
        resendInvitation(owner, trip, id).andExpect(status().isConflict()); // revoked
        UUID again = idOf(inviteEmail(owner, trip, marker + "-r@example.com").andExpect(status().isCreated()));
        resendInvitation(owner, trip, again).andExpect(status().isTooManyRequests()); // cooldown
        backdateLastSend(again, 120);
        resendInvitation(owner, trip, again).andExpect(status().isOk());
        resendInvitation(member, trip, again).andExpect(status().isForbidden());
        resendInvitation(insertUser(), trip, again).andExpect(status().isNotFound());
        resendInvitation(owner, trip, UUID.randomUUID()).andExpect(status().isNotFound());

        assertThat(output.getAll()).doesNotContain(marker).doesNotContain(memberEmail);
    }
}
