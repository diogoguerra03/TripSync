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
 * A successful accept revokes the account's other open invitations of that trip (by user id, or by the verified
 * email), so none of them can undo a later removal. Real PostgreSQL.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripInvitationSupersedeApiTest extends TripInviteeTestSupport {

    /** An invitee account: a username, and a verified email that is deliberately NOT users.email. */
    private record Person(UUID id, String name, String email) {
    }

    private static String uniqueUsername() {
        return "s" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
    }

    private Person person() {
        Person p = new Person(insertUser("Bea"), uniqueUsername(), uniqueEmail());
        setUsername(p.id(), p.name());
        emails.verified(p.id(), p.email());
        return p;
    }

    private void setUsername(UUID user, String username) {
        jdbc.update("UPDATE users SET username = ? WHERE id = ?", username, user);
    }

    private ResultActions inviteName(UUID owner, UUID trip, String username) throws Exception {
        return invite(owner, trip, "{\"username\":\"" + username + "\"}");
    }

    private UUID byName(UUID owner, UUID trip, Person p) throws Exception {
        return idOf(inviteName(owner, trip, p.name()).andExpect(status().isCreated()));
    }

    private Map<String, Object> row(String sql, UUID id) {
        return jdbc.queryForMap(sql, id);
    }

    private Map<String, Object> invitation(UUID id) {
        return row("SELECT * FROM trip_invitations WHERE id = ?", id);
    }

    private int openFor(UUID trip, Person p) {
        return jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE trip_id = ? AND status = 'PENDING' "
                + "AND (invitee_user_id = ? OR invitee_email = ?)", Integer.class, trip, p.id(), p.email());
    }

    private void assertSuperseded(UUID id) {
        Map<String, Object> row = invitation(id);
        assertThat(row.get("status")).isEqualTo("REVOKED");
        assertThat(row.get("responded_at")).isNotNull();
        assertThat(row.get("accepted_by")).isNull();
    }

    @Test
    void acceptingEitherKindRevokesTheOtherAndRemovalCannotBeUndone() throws Exception {
        for (boolean acceptEmail : new boolean[] {true, false}) {
            UUID owner = insertUser();
            UUID trip = sqlTrip(owner, "2027-05-01");
            Person bea = person();
            UUID emailInvite = inviteVia(owner, trip, bea.email());
            UUID nameInvite = byName(owner, trip, bea);
            UUID accepted = acceptEmail ? emailInvite : nameInvite;
            UUID other = acceptEmail ? nameInvite : emailInvite;
            int sends = sendRows(trip);

            accept(bea.id(), accepted).andExpect(status().isOk());

            assertThat(storedStatus(accepted)).isEqualTo("ACCEPTED");
            assertSuperseded(other);
            assertThat(sendRows(trip)).isEqualTo(sends); // no send event for the cleanup
            assertThat(bodyOf(listMine(bea.id()))).doesNotContain(other.toString());

            removeMember(owner, trip, bea.id()).andExpect(status().isNoContent());
            assertThat(codeOf(accept(bea.id(), other).andExpect(status().isGone()))).isEqualTo("invitation_revoked");
            accept(bea.id(), accepted).andExpect(status().isGone());
            assertThat(isMember(trip, bea.id())).isFalse();
        }
    }

    @Test
    void theEmailMatchedIsTheVerifiedOneNeverUsersEmail() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        Person bea = person();
        String stale = uniqueEmail();
        jdbc.update("UPDATE users SET email = ? WHERE id = ?", stale, bea.id());
        UUID toStale = seedPending(trip, owner, stale);
        UUID toVerified = seedPending(trip, owner, bea.email());
        // accept first syncs users.email from the token claim, so THIS is users.email when the cleanup runs
        String claim = bea.id() + "@example.com";
        UUID toClaim = seedPending(trip, owner, claim);

        accept(bea.id(), byName(owner, trip, bea)).andExpect(status().isOk());

        assertThat(jdbc.queryForObject("SELECT email FROM users WHERE id = ?", String.class, bea.id())).isEqualTo(claim);
        assertSuperseded(toVerified);
        assertThat(storedStatus(toClaim)).isEqualTo("PENDING");
        assertThat(storedStatus(toStale)).isEqualTo("PENDING");
    }

    @Test
    void otherAccountsAndOtherTripsAreNotTouched() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID otherTrip = sqlTrip(owner, "2027-06-01");
        Person bea = person();
        Person cal = person();
        jdbc.update("UPDATE users SET email = ? WHERE id = ?", bea.email(), cal.id()); // stale: looks like Bea
        UUID calByName = byName(owner, trip, cal);
        UUID calByEmail = seedPending(trip, owner, cal.email());
        UUID beaElsewhereByEmail = seedPending(otherTrip, owner, bea.email());
        UUID beaElsewhereByName = byName(owner, otherTrip, bea);

        accept(bea.id(), byName(owner, trip, bea)).andExpect(status().isOk());

        for (UUID untouched : List.of(calByName, calByEmail, beaElsewhereByEmail, beaElsewhereByName)) {
            assertThat(storedStatus(untouched)).isEqualTo("PENDING");
        }
    }

    @Test
    void terminalAndExpiredRowsKeepTheirHistory() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        Person bea = person();
        UUID toAccept = byName(owner, trip, bea); // first: creating also stores EXPIRED on due rows
        UUID declined = seedInvitation(trip, owner, bea.email(), "DECLINED", 300);
        UUID revoked = seedUserInvitation(trip, owner, bea.id(), "REVOKED", 300);
        UUID oldAccepted = seedUserInvitation(trip, owner, bea.id(), "ACCEPTED", 300);
        UUID expired = seedPending(trip, owner, bea.email());
        backdateToExpired(expired);
        List<Map<String, Object>> before = List.of(invitation(declined), invitation(revoked), invitation(oldAccepted),
                invitation(expired));

        accept(bea.id(), toAccept).andExpect(status().isOk());

        assertThat(List.of(invitation(declined), invitation(revoked), invitation(oldAccepted), invitation(expired)))
                .isEqualTo(before);
    }

    @Test
    void anExistingMemberConsumingOneAlsoClosesTheOtherAndKeepsTheirRole() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        Person bea = person();
        UUID emailInvite = inviteVia(owner, trip, bea.email());
        UUID nameInvite = byName(owner, trip, bea);
        addMember(trip, bea.id());

        accept(bea.id(), emailInvite).andExpect(status().isOk());

        assertSuperseded(nameInvite);
        assertThat(roleIn(trip, bea.id())).isEqualTo("MEMBER");
        assertThat(memberRows(trip)).isEqualTo(2);
    }

    @Test
    void aFailedAcceptClosesNothing() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        Person bea = person();
        UUID emailInvite = inviteVia(owner, trip, bea.email());
        UUID nameInvite = byName(owner, trip, bea);
        fillTripTo(trip, 50);

        assertThat(codeOf(accept(bea.id(), emailInvite).andExpect(status().isConflict()))).isEqualTo("trip_full");

        assertThat(openFor(trip, bea)).isEqualTo(2);
        assertThat(storedStatus(nameInvite)).isEqualTo("PENDING");
    }

    @Test
    void decliningOneLeavesTheOtherAsBefore() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        Person bea = person();
        UUID emailInvite = inviteVia(owner, trip, bea.email());
        UUID nameInvite = byName(owner, trip, bea);

        decline(bea.id(), emailInvite).andExpect(status().isNoContent());

        assertThat(storedStatus(nameInvite)).isEqualTo("PENDING");
    }

    @Test
    void renameAndReuseOfTheUsernameDoNotChangeWhatIsClosed() throws Exception {
        UUID owner = insertUser();
        UUID trip = sqlTrip(owner, "2027-05-01");
        Person bea = person();
        UUID nameInvite = byName(owner, trip, bea);
        UUID emailInvite = inviteVia(owner, trip, bea.email());
        setUsername(bea.id(), uniqueUsername());
        Person squatter = person();
        setUsername(squatter.id(), bea.name());
        UUID squatters = idOf(inviteName(owner, trip, bea.name()).andExpect(status().isCreated()));

        accept(bea.id(), emailInvite).andExpect(status().isOk());

        assertSuperseded(nameInvite);
        assertThat(storedStatus(squatters)).isEqualTo("PENDING");
        accept(squatter.id(), squatters).andExpect(status().isOk());
    }

    @Test
    void concurrentAcceptsOfBothAdmitOnceAndLeaveNothingOpen() throws Exception {
        UUID owner = insertUser();
        for (int round = 0; round < 8; round++) {
            UUID trip = sqlTrip(owner, "2027-05-01");
            Person bea = person();
            UUID emailInvite = inviteVia(owner, trip, bea.email());
            UUID nameInvite = byName(owner, trip, bea);
            List<Callable<ResultActions>> tasks = List.of(() -> accept(bea.id(), emailInvite),
                    () -> accept(bea.id(), nameInvite));

            List<ResultActions> results = runTogether(tasks);

            assertThat(results).extracting(TripDbTestSupport::statusOf).containsExactlyInAnyOrder(200, 410);
            assertThat(openFor(trip, bea)).isZero();
            assertThat(memberRows(trip)).isEqualTo(2);
            assertThat(List.of(storedStatus(emailInvite), storedStatus(nameInvite)))
                    .containsExactlyInAnyOrder("ACCEPTED", "REVOKED");
        }
    }

    @Test
    void anAcceptRacingTheCreationOfTheOtherInvitationLeavesNothingOpen() throws Exception {
        UUID owner = insertUser();
        for (int round = 0; round < 10; round++) {
            UUID trip = sqlTrip(owner, "2027-05-01");
            Person bea = person();
            UUID emailInvite = inviteVia(owner, trip, bea.email());
            List<Callable<ResultActions>> tasks = List.of(() -> accept(bea.id(), emailInvite),
                    () -> inviteName(owner, trip, bea.name()));

            List<ResultActions> results = runTogether(tasks);

            // Either the creation came first (201, then revoked by the accept) or after it (409 already_member).
            assertThat(statusOf(results.get(0))).isEqualTo(200);
            assertThat(statusOf(results.get(1))).isIn(201, 409);
            assertThat(openFor(trip, bea)).isZero();
        }
    }
}
