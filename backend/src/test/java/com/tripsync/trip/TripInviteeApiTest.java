package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.LoggerContext;
import com.tripsync.auth.EmailVerificationException.Reason;
import com.tripsync.testsupport.ControllableEmailVerification;
import com.zaxxer.hikari.HikariDataSource;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/**
 * The invitee endpoints end to end against real PostgreSQL: the real security chain, services and SQL, with the
 * Supabase call replaced by {@link ControllableEmailVerification} (the verified email is chosen per test user and
 * is deliberately NOT the email in the user's JWT or users row).
 *
 * <p>Logging scope of this class: the privacy test only proves that APPLICATION-level logging at DEBUG (root
 * and everything below, which includes the dev profile's {@code com.tripsync: DEBUG}) never prints the invitee
 * email while the invitee flows run. It does NOT prove anything about JDBC bind-parameter logging: the
 * {@code org.springframework.jdbc.core.StatementCreatorUtils} and {@code org.hibernate.orm.jdbc.bind} loggers
 * print bound values (emails included) at TRACE, so TRACE for them must never be enabled outside a local
 * debugging session. No profile does so: {@code ApplicationLoggingConfigTest} asserts that application.yml,
 * application-dev.yml and application-prod.yml configure no TRACE level and no JDBC/bind logger.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
@ExtendWith(OutputCaptureExtension.class)
class TripInviteeApiTest extends TripInviteeTestSupport {

    @Autowired
    DataSource dataSource;

    private final List<String> loggerNames = List.of("ROOT");
    private final List<Level> previousLevels = new ArrayList<>();

    @BeforeEach
    void debugLogging() {
        LoggerContext context = (LoggerContext) LoggerFactory.getILoggerFactory();
        for (String name : loggerNames) {
            previousLevels.add(context.getLogger(name).getLevel());
        }
        context.getLogger("ROOT").setLevel(Level.DEBUG);
    }

    @AfterEach
    void restoreLogging() {
        LoggerContext context = (LoggerContext) LoggerFactory.getILoggerFactory();
        for (int i = 0; i < loggerNames.size(); i++) {
            context.getLogger(loggerNames.get(i)).setLevel(previousLevels.get(i));
        }
        previousLevels.clear();
    }

    private static Set<String> names(JsonNode node) {
        return new TreeSet<>(node.propertyNames());
    }

    // ---- list

    @Test
    void theListHasMyPendingUnexpiredInvitationsNewestFirstAndNothingElse() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID me = invitee(email);
        UUID older = seedInvitation(trip, owner, email, "PENDING", 600);
        UUID tripB = sqlTrip(owner, "2027-05-01");
        UUID newer = seedInvitation(tripB, owner, email, "PENDING", 60);
        UUID tripC = sqlTrip(owner, "2027-06-01");
        UUID expired = seedPending(tripC, owner, email);
        backdateToExpired(expired);
        UUID tripD = sqlTrip(owner, "2027-07-01");
        seedInvitation(tripD, owner, email, "REVOKED", 90);
        UUID tripE = sqlTrip(owner, "2027-08-01");
        seedInvitation(tripE, owner, email, "DECLINED", 90);
        UUID tripF = sqlTrip(owner, "2027-09-01");
        seedInvitation(tripF, owner, email, "ACCEPTED", 90);
        seedPending(sqlTrip(owner, "2027-10-01"), owner, uniqueEmail()); // somebody else's

        String body = bodyOf(listMine(me).andExpect(status().isOk()));

        assertThat(ids(body)).containsExactly(newer, older);
        assertThat(emails.calls()).isEqualTo(1);
    }

    @Test
    void theListIsCappedAt100AndOrderedNewestFirst() throws Exception {
        UUID owner = insertUser();
        String email = uniqueEmail();
        UUID me = invitee(email);
        List<UUID> expected = new ArrayList<>();
        for (int i = 1; i <= 105; i++) {
            UUID trip = sqlTrip(owner, "2027-01-01");
            expected.add(seedInvitation(trip, owner, email, "PENDING", 1000 + i));
        }

        List<UUID> ids = ids(bodyOf(listMine(me).andExpect(status().isOk())));

        assertThat(ids).hasSize(100).containsExactlyElementsOf(expected.subList(0, 100));
    }

    @Test
    void anEmptyListIsAnEmptyArray() throws Exception {
        listMine(invitee(uniqueEmail())).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(0));
    }

    // ---- get / preview

    @Test
    void thePreviewShowsExactlyTheWhitelistedFieldsAndNoIdsOrEmails() throws Exception {
        UUID owner = insertUser("Olivia Owner");
        UUID trip = sqlTrip(owner, "2027-04-10");
        jdbc.update("UPDATE trips SET description = 'secret plans' WHERE id = ?", trip);
        String email = uniqueEmail();
        UUID me = invitee(email);
        UUID id = seedPending(trip, owner, email);

        ResultActions result = getMine(me, id).andExpect(status().isOk());
        String body = bodyOf(result);
        JsonNode json = JSON.readTree(body);

        assertThat(names(json)).containsExactly("createdAt", "expiresAt", "id", "invitedBy", "status", "trip");
        assertThat(names(json.get("trip"))).containsExactly("destinationCity", "destinationCountry", "endDate", "name",
                "startDate");
        assertThat(names(json.get("invitedBy"))).containsExactly("displayName");
        assertThat(json.get("invitedBy").get("displayName").asString()).isEqualTo("Olivia Owner");
        assertThat(json.get("status").asString()).isEqualTo("PENDING");
        assertThat(json.get("trip").get("startDate").asString()).isEqualTo("2027-04-10");
        assertThat(body).doesNotContain(trip.toString()).doesNotContain(owner.toString()).doesNotContain(email)
                .doesNotContain(owner + "@example.com").doesNotContain("secret plans");
    }

    @Test
    void theEffectiveStatusIsReportedForEveryTerminalState() throws Exception {
        UUID owner = insertUser();
        String email = uniqueEmail();
        UUID me = invitee(email);
        UUID expired = seedPending(sqlTrip(owner, "2027-01-01"), owner, email);
        backdateToExpired(expired);
        UUID storedExpired = seedInvitation(sqlTrip(owner, "2027-01-02"), owner, email, "EXPIRED", 60);
        UUID revoked = seedInvitation(sqlTrip(owner, "2027-01-03"), owner, email, "REVOKED", 60);
        UUID declined = seedInvitation(sqlTrip(owner, "2027-01-04"), owner, email, "DECLINED", 60);
        UUID accepted = seedInvitation(sqlTrip(owner, "2027-01-05"), owner, email, "ACCEPTED", 60);

        getMine(me, expired).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("EXPIRED"));
        getMine(me, storedExpired).andExpect(jsonPath("$.status").value("EXPIRED"));
        JsonNode revokedJson = JSON.readTree(bodyOf(getMine(me, revoked).andExpect(jsonPath("$.status").value("REVOKED"))));
        assertThat(names(revokedJson)).containsExactly("createdAt", "expiresAt", "id", "status"); // no trip, no invitedBy
        assertThat(revokedJson.get("id").asString()).isEqualTo(revoked.toString());
        getMine(me, declined).andExpect(jsonPath("$.status").value("DECLINED")).andExpect(jsonPath("$.trip.name").exists());
        getMine(me, accepted).andExpect(jsonPath("$.status").value("ACCEPTED"));
        assertThat(storedStatus(expired)).isEqualTo("PENDING"); // reads never write
    }

    @Test
    void anotherAccountsInvitationAndAnUnknownIdAreByteIdentical404sForEveryEndpoint() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String emailA = uniqueEmail();
        UUID id = inviteVia(owner, trip, emailA);
        UUID b = invitee(uniqueEmail());
        insertUser();
        UUID unknown = UUID.randomUUID();

        List<String> bodies = new ArrayList<>();
        for (UUID target : List.of(id, unknown)) {
            bodies.add(bodyOf(getMine(b, target).andExpect(status().isNotFound())));
            bodies.add(bodyOf(accept(b, target).andExpect(status().isNotFound())));
            bodies.add(bodyOf(decline(b, target).andExpect(status().isNotFound())));
        }

        assertThat(bodies).hasSize(6).containsOnly(bodies.get(0));
        assertThat(bodies.get(0)).contains("Invitation not found.").doesNotContain(id.toString())
                .doesNotContain(trip.toString());
        assertThat(storedStatus(id)).isEqualTo("PENDING");
        assertThat(memberRows(trip)).isEqualTo(1);
        // The list of B does not contain A's invitation either.
        listMine(b).andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void theJwtEmailClaimAndTheUsersRowEmailAreNeverUsedToFindInvitations() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        UUID attacker = newUser();
        // The attacker's JWT claim and users row claim the victim's email, but Supabase verified another one.
        String victimEmail = uniqueEmail();
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'X')", attacker, victimEmail);
        emails.verified(attacker, uniqueEmail());
        UUID id = inviteVia(owner, trip, victimEmail);

        mockMvc.perform(get("/api/v1/invitations/" + id).with(
                org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt()
                        .jwt(j -> j.subject(attacker.toString()).claim("email", victimEmail))))
                .andExpect(status().isNotFound());
        accept(attacker, id).andExpect(status().isNotFound());
        assertThat(isMember(trip, attacker)).isFalse();
    }

    // ---- verification

    @Test
    void everyVerificationFailureIsItsDocumentedStatusBeforeAnyInvitationIsLookedAtOrChanged() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = newUser(); // no users row yet

        Map<Reason, Integer> statuses = Map.of(Reason.UNAUTHENTICATED, 401, Reason.NOT_VERIFIED, 403,
                Reason.UNAVAILABLE, 503, Reason.BAD_RESPONSE, 502);
        for (var entry : statuses.entrySet()) {
            emails.failing(me, entry.getKey());
            for (UUID target : List.of(id, UUID.randomUUID())) { // known and unknown ids: the same answer
                List<ResultActions> results = List.of(listMine(me), getMine(me, target), accept(me, target), decline(me, target));
                for (ResultActions r : results) {
                    r.andExpect(status().is(entry.getValue()))
                            .andExpect(content().string(not(containsString(id.toString()))))
                            .andExpect(content().string(not(containsString(email))))
                            .andExpect(jsonPath("$.code").doesNotExist());
                }
            }
        }
        assertThat(storedStatus(id)).isEqualTo("PENDING");
        assertThat(memberRows(trip)).isEqualTo(1);
        assertThat(usersRows(me)).isZero(); // verification precedes provisioning
    }

    @Test
    void anInvalidOrMissingTokenIs401FromTheSecurityChainWithoutCallingVerification() throws Exception {
        // A bare mock decoder returns null, which a real JwtDecoder never does: it throws for an invalid token.
        when(jwtDecoder.decode(anyString())).thenThrow(new BadJwtException("invalid token"));

        // Missing token: the bearer filter does not authenticate, the decoder is never asked.
        mockMvc.perform(get("/api/v1/invitations")).andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        verifyNoInteractions(jwtDecoder);

        // Invalid token: the decoder rejects it, the chain answers 401 invalid_token without echoing the token.
        mockMvc.perform(get("/api/v1/invitations").header("Authorization", "Bearer garbage"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer error=\"invalid_token\""))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(content().string(not(containsString("garbage"))));
        verify(jwtDecoder).decode("garbage");
        assertThat(emails.calls()).isZero();
    }

    @Test
    void aBadIdIsA400AndNeverReachesVerification() throws Exception {
        UUID me = invitee(uniqueEmail());
        getMine(me, "nope").andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Invalid invitation id."));
        accept(me, "3-3-3-3-3").andExpect(status().isBadRequest());
        decline(me, "x").andExpect(status().isBadRequest());
        assertThat(emails.calls()).isZero();
    }

    @Test
    void theDatabaseIsNeverTouchedByATransactionOrAConnectionWhileSupabaseIsBeingAsked() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);
        HikariDataSource pool = dataSource.unwrap(HikariDataSource.class);
        AtomicInteger activeConnections = new AtomicInteger(-1);
        emails.onVerify(() -> activeConnections.set(pool.getHikariPoolMXBean().getActiveConnections()));

        listMine(me).andExpect(status().isOk());
        assertThat(activeConnections.get()).isZero();
        activeConnections.set(-1);
        accept(me, id).andExpect(status().isOk());

        assertThat(activeConnections.get()).isZero();
        assertThat(emails.transactionActiveDuringCalls()).containsExactly(false, false);
    }

    // ---- accept

    @Test
    void acceptingMakesTheCallerAMemberAndTheTripVisibleToThem() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);

        accept(me, id).andExpect(status().isOk())
                .andExpect(jsonPath("$.tripId").value(trip.toString()))
                .andExpect(jsonPath("$.role").value("MEMBER"))
                .andExpect(content().string(not(containsString(email))));

        assertThat(roleIn(trip, me)).isEqualTo("MEMBER");
        assertThat(memberRows(trip)).isEqualTo(2);
        assertThat(storedStatus(id)).isEqualTo("ACCEPTED");
        assertThat(acceptedBy(id)).isEqualTo(me.toString());
        assertThat(jdbc.queryForObject("SELECT responded_at >= created_at FROM trip_invitations WHERE id = ?", Boolean.class, id)).isTrue();
        // Provisioned from the JWT; the users row is NOT what authorized the accept.
        assertThat(jdbc.queryForObject("SELECT email FROM users WHERE id = ?", String.class, me)).isEqualTo(me + "@example.com");
        mockMvc.perform(get("/api/v1/trips").with(token(me))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(trip.toString()))
                .andExpect(jsonPath("$.items[0].role").value("MEMBER"))
                .andExpect(jsonPath("$.items[0].memberCount").value(2));
        getTrip(me, trip).andExpect(status().isOk()).andExpect(jsonPath("$.role").value("MEMBER"));
        listMembers(me, trip).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[1].userId").value(me.toString()))
                .andExpect(jsonPath("$.items[1].role").value("MEMBER"));
        listMine(me).andExpect(jsonPath("$.items.length()").value(0));
        getMine(me, id).andExpect(jsonPath("$.status").value("ACCEPTED"));
        // The owner sees it as ACCEPTED and cannot revoke it any more.
        listInvitations(owner, trip, "?status=ALL").andExpect(jsonPath("$.items[0].status").value("ACCEPTED"));
        revokeInvitation(owner, trip, id).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("invitation_not_pending"));
    }

    @Test
    void anAcceptedMemberHasMemberPermissionsOnly() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID me = invitee(email);
        accept(me, inviteVia(owner, trip, email)).andExpect(status().isOk());

        patchTrip(me, trip, "{\"name\":\"Hacked\"}").andExpect(status().isForbidden());
        deleteTrip(me, trip).andExpect(status().isForbidden());
        inviteEmail(me, trip, uniqueEmail()).andExpect(status().isForbidden());
        removeMember(me, trip, owner).andExpect(status().isForbidden());
        assertThat(tripExists(trip)).isEqualTo(1);
        leave(me, trip).andExpect(status().isNoContent());
        assertThat(isMember(trip, me)).isFalse();
    }

    @Test
    void acceptingTwiceIsIdempotentAndLeavesOneMemberRow() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);

        String first = bodyOf(accept(me, id).andExpect(status().isOk()));
        String second = bodyOf(accept(me, id).andExpect(status().isOk()));

        assertThat(second).isEqualTo(first);
        assertThat(memberRows(trip)).isEqualTo(2);
        assertThat(invitationRows(trip, "ACCEPTED")).isEqualTo(1);
    }

    @Test
    void acceptingAfterBeingRemovedOrAfterLeavingIs410AndNeverRecreatesTheMembership() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);
        accept(me, id).andExpect(status().isOk());

        removeMember(owner, trip, me).andExpect(status().isNoContent());
        accept(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_already_used"));
        assertThat(isMember(trip, me)).isFalse();
        decline(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_already_used"));

        // A fresh invitation works again; leaving afterwards behaves the same way.
        UUID again = inviteVia(owner, trip, email);
        accept(me, again).andExpect(status().isOk());
        leave(me, trip).andExpect(status().isNoContent());
        accept(me, again).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_already_used"));
        assertThat(isMember(trip, me)).isFalse();
    }

    @Test
    void anInvitationAcceptedByAnotherAccountIs410AlreadyUsed() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-01-01");
        String email = uniqueEmail();
        UUID id = seedInvitation(trip, owner, email, "ACCEPTED", 60); // accepted_by = owner (another account)
        UUID me = invitee(email);

        accept(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_already_used"));
        decline(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_already_used"));
        assertThat(isMember(trip, me)).isFalse();
    }

    @Test
    void anExpiredInvitationCannotBeAcceptedOrDeclinedAndNothingIsWritten() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID me = invitee(email);
        UUID pastExpiry = inviteVia(owner, trip, email);
        backdateToExpired(pastExpiry);
        UUID storedExpired = seedInvitation(trip, owner, email, "EXPIRED", 60);

        for (UUID id : List.of(pastExpiry, storedExpired)) {
            accept(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_expired"));
            decline(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_expired"));
        }
        assertThat(storedStatus(pastExpiry)).isEqualTo("PENDING"); // the flip is left to the owner's next write
        assertThat(isMember(trip, me)).isFalse();
        // The owner can invite the same email again (the lazy flip frees the slot).
        inviteEmail(owner, trip, email).andExpect(status().isCreated());
        assertThat(storedStatus(pastExpiry)).isEqualTo("EXPIRED");
    }

    @Test
    void aRevokedInvitationIs410OnAcceptAndDecline() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);
        revokeInvitation(owner, trip, id).andExpect(status().isNoContent());

        accept(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_revoked"));
        decline(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_revoked"));
        getMine(me, id).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REVOKED"))
                .andExpect(jsonPath("$.id").value(id.toString())).andExpect(jsonPath("$.createdAt").exists())
                .andExpect(jsonPath("$.expiresAt").exists()).andExpect(jsonPath("$.trip").doesNotExist())
                .andExpect(jsonPath("$.invitedBy").doesNotExist());
        listMine(me).andExpect(jsonPath("$.items.length()").value(0)); // the list is PENDING only
        assertThat(isMember(trip, me)).isFalse();
    }

    // ---- decline

    @Test
    void decliningStoresDeclinedWithoutMembershipAndIsIdempotent() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);

        decline(me, id).andExpect(status().isNoContent()).andExpect(content().string(""));
        decline(me, id).andExpect(status().isNoContent());

        assertThat(storedStatus(id)).isEqualTo("DECLINED");
        assertThat(jdbc.queryForObject("SELECT responded_at >= created_at AND accepted_by IS NULL FROM trip_invitations WHERE id = ?",
                Boolean.class, id)).isTrue();
        assertThat(isMember(trip, me)).isFalse();
        assertThat(usersRows(me)).isZero(); // decline does not provision
        accept(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_declined"));
        getMine(me, id).andExpect(jsonPath("$.status").value("DECLINED"));
        listMine(me).andExpect(jsonPath("$.items.length()").value(0));
        // The owner may invite again after a decline.
        inviteEmail(owner, trip, email).andExpect(status().isCreated());
    }

    @Test
    void anAcceptedInvitationCannotBeDeclinedAfterwards() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = inviteVia(owner, trip, email);
        UUID me = invitee(email);
        accept(me, id).andExpect(status().isOk());

        decline(me, id).andExpect(status().isGone()).andExpect(jsonPath("$.code").value("invitation_already_used"));
        assertThat(isMember(trip, me)).isTrue();
        assertThat(storedStatus(id)).isEqualTo("ACCEPTED");
    }

    // ---- member cap

    @Test
    void aFullTripAnswers409TripFullAndTheInvitationStaysPending() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = seedPending(trip, owner, email);
        fillTripTo(trip, TripOwnership.MEMBER_LIMIT);
        UUID me = invitee(email);

        accept(me, id).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("trip_full"));

        assertThat(memberRows(trip)).isEqualTo(50);
        assertThat(storedStatus(id)).isEqualTo("PENDING");
        assertThat(isMember(trip, me)).isFalse();
    }

    @Test
    void theFiftiethMemberCanStillJoin() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID id = seedPending(trip, owner, email);
        fillTripTo(trip, TripOwnership.MEMBER_LIMIT - 1);
        UUID me = invitee(email);

        accept(me, id).andExpect(status().isOk());

        assertThat(memberRows(trip)).isEqualTo(50);
    }

    @Test
    void anExistingMemberWithAPendingInvitationConsumesItEvenInAFullTripAndKeepsOneRow() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        UUID me = invitee(email);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'M')", me, me + "@example.com");
        addMember(trip, me);
        UUID id = seedPending(trip, owner, email);
        fillTripTo(trip, TripOwnership.MEMBER_LIMIT);

        accept(me, id).andExpect(status().isOk()).andExpect(jsonPath("$.role").value("MEMBER"));

        assertThat(memberRows(trip)).isEqualTo(50);
        assertThat(storedStatus(id)).isEqualTo("ACCEPTED");
        assertThat(acceptedBy(id)).isEqualTo(me.toString());
    }

    // ---- privacy

    @Test
    void applicationLogsAtDebugNeverContainTheInviteeEmailForAnyInviteeFlow(CapturedOutput output) throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String marker = "privacy" + UUID.randomUUID().toString().replace("-", "");
        String email = marker + "-a@example.com";
        String other = marker + "-b@example.com";
        UUID id = inviteVia(owner, trip, email);
        UUID otherId = inviteVia(owner, trip, other);
        UUID me = invitee(email);
        UUID stranger = invitee(marker + "-c@example.com");
        UUID unverified = newUser();

        listMine(me).andExpect(status().isOk());
        getMine(me, id).andExpect(status().isOk());
        getMine(stranger, id).andExpect(status().isNotFound());
        accept(stranger, otherId).andExpect(status().isNotFound());
        decline(me, otherId).andExpect(status().isNotFound());
        accept(me, id).andExpect(status().isOk());
        accept(me, id).andExpect(status().isOk());
        decline(me, id).andExpect(status().isGone());
        for (Reason reason : Reason.values()) {
            emails.failing(unverified, reason);
            listMine(unverified);
            accept(unverified, id);
        }

        assertThat(output.getAll()).doesNotContain(marker);
    }
}
