package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * Membership-based access and the member endpoints end to end (real PostgreSQL, real security filter chain
 * with fake JWTs). Members are seeded with SQL because the invitation flow does not exist yet.
 */
@TripDbTest
class TripMembershipApiTest extends TripDbTestSupport {

    private static String bodyOf(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString();
    }

    // ---- create: owner membership

    @Test
    void postCreatesTheOwnerMembershipAtomicallyWithTheTripAndReportsRoleOwnerAndMemberCountOne() throws Exception {
        UUID me = newUser();

        String created = bodyOf(postTrip(me, body()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.role").value("OWNER"))
                .andExpect(jsonPath("$.memberCount").value(1))
                .andExpect(jsonPath("$.ownerId").value(me.toString())));
        UUID trip = UUID.fromString(JSON.readTree(created).get("id").asString());

        assertThat(memberRows(trip)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ?",
                String.class, trip, me)).isEqualTo("OWNER");
        // same transaction, so now() is the same instant for both columns
        assertThat(jdbc.queryForObject("SELECT m.joined_at = t.created_at FROM trips t JOIN trip_members m "
                + "ON m.trip_id = t.id WHERE t.id = ?", Boolean.class, trip)).isTrue();
        getTrip(me, trip).andExpect(status().isOk()).andExpect(jsonPath("$.role").value("OWNER"))
                .andExpect(jsonPath("$.memberCount").value(1));
    }

    @Test
    void anOwnerInTheBodyIsStillIgnoredAndTheOnlyMembershipBelongsToTheCaller() throws Exception {
        UUID me = newUser();
        UUID victim = insertUser();
        var request = body();
        request.put("ownerId", victim.toString());

        UUID trip = UUID.fromString(JSON.readTree(bodyOf(postTrip(me, request).andExpect(status().isCreated())))
                .get("id").asString());

        assertThat(isMember(trip, me)).isTrue();
        assertThat(isMember(trip, victim)).isFalse();
        assertThat(memberRows(trip)).isEqualTo(1);
    }

    // ---- reads through membership

    @Test
    void aJoinedTripIsReadableWithRoleMemberOwnerIdAndMemberCountAndAppearsInTheList() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);
        addMember(trip, insertUser());

        getTrip(guest, trip).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(trip.toString()))
                .andExpect(jsonPath("$.ownerId").value(owner.toString()))
                .andExpect(jsonPath("$.role").value("MEMBER"))
                .andExpect(jsonPath("$.memberCount").value(3))
                .andExpect(jsonPath("$.length()").value(13));
        getTrip(owner, trip).andExpect(jsonPath("$.role").value("OWNER")).andExpect(jsonPath("$.memberCount").value(3));
        mockMvc.perform(get("/api/v1/trips").with(token(guest))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(trip.toString()))
                .andExpect(jsonPath("$.items[0].role").value("MEMBER"))
                .andExpect(jsonPath("$.items[0].memberCount").value(3));
    }

    @Test
    void theListMixesOwnedAndJoinedTripsOrderedByStartDateThenIdAndExcludesOthers() throws Exception {
        UUID me = insertUser();
        UUID other = insertUser();
        UUID ownedLate = sqlTrip(me, "2027-09-01");
        UUID joinedEarly = sqlTrip(other, "2027-01-01");
        UUID joinedMiddle = sqlTrip(other, "2027-05-01");
        UUID notMine = sqlTrip(other, "2027-02-01");
        addMember(joinedEarly, me);
        addMember(joinedMiddle, me);

        var json = JSON.readTree(bodyOf(mockMvc.perform(get("/api/v1/trips").with(token(me))).andExpect(status().isOk())));

        List<String> ids = new ArrayList<>();
        List<String> roles = new ArrayList<>();
        json.get("items").forEach(i -> {
            ids.add(i.get("id").asString());
            roles.add(i.get("role").asString());
        });
        assertThat(ids).containsExactly(joinedEarly.toString(), joinedMiddle.toString(), ownedLate.toString());
        assertThat(roles).containsExactly("MEMBER", "MEMBER", "OWNER");
        assertThat(ids).doesNotContain(notMine.toString());
    }

    @Test
    void tiesOnStartDateAreBrokenByTripId() throws Exception {
        UUID me = insertUser();
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            ids.add(sqlTrip(me, "2027-03-03"));
        }

        var json = JSON.readTree(bodyOf(mockMvc.perform(get("/api/v1/trips").with(token(me))).andExpect(status().isOk())));

        List<String> listed = new ArrayList<>();
        json.get("items").forEach(i -> listed.add(i.get("id").asString()));
        assertThat(listed).isSortedAccordingTo(String::compareTo).containsExactlyInAnyOrderElementsOf(
                ids.stream().map(UUID::toString).toList());
    }

    @Test
    void theListCapOf200AppliesToJoinedTripsToo() throws Exception {
        UUID me = insertUser();
        UUID host = insertUser();
        jdbc.update("WITH t AS (INSERT INTO trips (owner_id, name, destination_city, destination_country, start_date, end_date) "
                + "SELECT ?, 'T' || g, 'C', 'PT', date '2027-01-01' + g, date '2027-01-01' + g FROM generate_series(1, 201) g "
                + "RETURNING id, owner_id), o AS (INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t RETURNING trip_id) "
                + "INSERT INTO trip_members (trip_id, user_id, role) SELECT trip_id, ?, 'MEMBER' FROM o", host, me);

        mockMvc.perform(get("/api/v1/trips").with(token(me))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(200))
                .andExpect(jsonPath("$.items[0].startDate").value("2027-01-02"))
                .andExpect(jsonPath("$.items[199].startDate").value("2027-07-20"))
                .andExpect(jsonPath("$.items[0].role").value("MEMBER"))
                .andExpect(jsonPath("$.items[0].memberCount").value(2));
    }

    // ---- MEMBER vs owner-only operations

    @Test
    void aMemberGets403OnPatchAndDeleteBeforeAnyBodyValidationAndTheTripIsUntouched() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);
        var before = row(trip);

        for (String json : new String[] {"{\"name\":\"Hijacked\"}", "{}", "{\"name\":\"\"}", "{\"startDate\":\"2099-01-01\"}", "{\"id\":\"x\"}"}) {
            patchTrip(guest, trip, json)
                    .andExpect(status().isForbidden())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.status").value(403))
                    .andExpect(jsonPath("$.title").value("Forbidden"))
                    .andExpect(jsonPath("$.detail").value("You do not have permission to do this."))
                    .andExpect(jsonPath("$.errors").doesNotExist())
                    .andExpect(content().string(not(containsString(trip.toString()))));
        }
        deleteTrip(guest, trip).andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("You do not have permission to do this."));

        assertThat(row(trip)).isEqualTo(before);
        assertThat(memberRows(trip)).isEqualTo(2);
        patchTrip(owner, trip, "{\"name\":\"Owner can\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("OWNER")).andExpect(jsonPath("$.memberCount").value(2));
    }

    @Test
    void theOwnerCanDeleteATripWithMembersAndTheMembersLoseItImmediately() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);

        deleteTrip(owner, trip).andExpect(status().isNoContent());

        assertThat(memberRows(trip)).isZero();
        getTrip(guest, trip).andExpect(status().isNotFound());
        getTrip(owner, trip).andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/trips").with(token(guest))).andExpect(jsonPath("$.items.length()").value(0));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, guest)).isEqualTo(1);
    }

    // ---- non-member == missing == 404, identical, on every route

    private record Route(String name, java.util.function.Function<UUID, MockHttpServletRequestBuilder> request) {
        @Override
        public String toString() {
            return name;
        }
    }

    private List<Route> routes(UUID someUser) {
        String json = "{\"name\":\"x\"}";
        return List.of(
                new Route("GET trip", t -> get("/api/v1/trips/" + t)),
                new Route("PATCH valid", t -> patch("/api/v1/trips/" + t).contentType(MediaType.APPLICATION_JSON).content(json)),
                new Route("PATCH invalid", t -> patch("/api/v1/trips/" + t).contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"\"}")),
                new Route("PATCH empty", t -> patch("/api/v1/trips/" + t).contentType(MediaType.APPLICATION_JSON).content("{}")),
                new Route("DELETE trip", t -> delete("/api/v1/trips/" + t)),
                new Route("GET members", t -> get("/api/v1/trips/" + t + "/members")),
                new Route("DELETE member", t -> delete("/api/v1/trips/" + t + "/members/" + someUser)),
                new Route("POST leave", t -> post("/api/v1/trips/" + t + "/leave")),
                new Route("POST ownership", t -> post("/api/v1/trips/" + t + "/ownership")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"userId\":\"" + someUser + "\"}")));
    }

    @Test
    void aNonMemberGetsTheSame404AsForAMissingTripOnEveryTripRouteAndNothingChanges() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID outsider = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);
        var before = row(trip);

        for (Route route : routes(guest)) {
            String notMember = bodyOf(mockMvc.perform(route.request().apply(trip).with(token(outsider)))
                    .andExpect(status().isNotFound())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.errors").doesNotExist())
                    .andExpect(jsonPath("$.detail").value("Trip not found.")));
            String missing = bodyOf(mockMvc.perform(route.request().apply(UUID.randomUUID()).with(token(outsider)))
                    .andExpect(status().isNotFound()));
            assertThat(notMember).as(route.name()).isEqualTo(missing);
        }

        assertThat(row(trip)).isEqualTo(before);
        assertThat(memberRows(trip)).isEqualTo(2);
        assertThat(isMember(trip, outsider)).isFalse();
    }

    @Test
    void theOutsidersRemoveAnswerDoesNotDependOnWhetherTheTargetIsAMember() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID outsider = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);

        String realMember = bodyOf(removeMember(outsider, trip, guest).andExpect(status().isNotFound()));
        String owned = bodyOf(removeMember(outsider, trip, owner).andExpect(status().isNotFound()));
        String random = bodyOf(removeMember(outsider, trip, UUID.randomUUID()).andExpect(status().isNotFound()));

        assertThat(realMember).isEqualTo(owned).isEqualTo(random);
        assertThat(isMember(trip, guest)).isTrue();
    }

    // ---- GET members

    @Test
    void membersAreListedOwnerFirstThenByJoinedAtThenUserIdWithoutEmails() throws Exception {
        UUID owner = insertUser("Olivia Owner");
        UUID trip = sqlTrip(owner, "2027-01-01");
        jdbc.update("UPDATE trip_members SET joined_at = timestamptz '2020-01-01 00:00:00+00' WHERE trip_id = ?", trip);
        Instant t1 = Instant.parse("2026-03-01T10:00:00Z");
        Instant t0 = Instant.parse("2026-02-01T10:00:00Z");
        UUID late = insertUser("Late");
        UUID early = insertUser("Early");
        UUID tieA = insertUser("TieA");
        UUID tieB = insertUser("TieB");
        addMember(trip, late, t1.plusSeconds(3600));
        addMember(trip, early, t0);
        addMember(trip, tieA, t1);
        addMember(trip, tieB, t1);
        // PostgreSQL orders uuids as unsigned bytes = lexicographic order of the lower-case hex text
        // (java.util.UUID.compareTo compares SIGNED longs and would disagree for ids starting with 8-f)
        UUID lowerTie = tieA.toString().compareTo(tieB.toString()) < 0 ? tieA : tieB;
        UUID higherTie = lowerTie.equals(tieA) ? tieB : tieA;

        String json = bodyOf(listMembers(tieA, trip).andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$.items.length()").value(5))
                .andExpect(jsonPath("$.items[0].length()").value(4))
                .andExpect(content().string(not(containsString("email"))))
                .andExpect(content().string(not(containsString("@example.com")))));

        List<String> order = new ArrayList<>();
        JSON.readTree(json).get("items").forEach(i -> order.add(i.get("userId").asString()));
        assertThat(order).containsExactly(owner.toString(), early.toString(), lowerTie.toString(),
                higherTie.toString(), late.toString());
        var first = JSON.readTree(json).get("items").get(0);
        assertThat(first.get("displayName").asString()).isEqualTo("Olivia Owner");
        assertThat(first.get("role").asString()).isEqualTo("OWNER");
        assertThat(Instant.parse(first.get("joinedAt").asString())).isEqualTo(Instant.parse("2020-01-01T00:00:00Z"));
        assertThat(JSON.readTree(json).get("items").get(1).get("role").asString()).isEqualTo("MEMBER");
    }

    @Test
    void theOwnerAndTheMembersBothSeeTheListAndOwnerFirstEvenWhenJoinedLater() throws Exception {
        UUID owner = insertUser("Owner");
        UUID trip = sqlTrip(owner, "2027-01-01");
        UUID guest = insertUser("Guest");
        addMember(trip, guest, Instant.parse("2000-01-01T00:00:00Z")); // joined "before" the owner row existed
        jdbc.update("UPDATE trip_members SET joined_at = timestamptz '2030-01-01 00:00:00+00' WHERE trip_id = ? AND role = 'OWNER'", trip);

        for (UUID viewer : List.of(owner, guest)) {
            listMembers(viewer, trip).andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[0].userId").value(owner.toString()))
                    .andExpect(jsonPath("$.items[0].role").value("OWNER"))
                    .andExpect(jsonPath("$.items[1].userId").value(guest.toString()));
        }
    }

    @Test
    void theMemberListIsCappedAt50KeepsTheOwnerAndSkipsNoEmail() throws Exception {
        UUID owner = insertUser("Owner");
        UUID trip = sqlTrip(owner, "2027-01-01");
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 52; i++) {
            ids.add(insertUser("M" + i));
        }
        for (int i = 0; i < ids.size(); i++) {
            addMember(trip, ids.get(i), Instant.parse("2026-01-01T00:00:00Z").plusSeconds(i));
        }

        listMembers(owner, trip).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].role").value("OWNER"))
                .andExpect(jsonPath("$.items[1].userId").value(ids.get(0).toString()))
                .andExpect(jsonPath("$.items[49].userId").value(ids.get(48).toString()));
        getTrip(owner, trip).andExpect(jsonPath("$.memberCount").value(53)); // the count is not capped
    }

    /** The maximum a trip may have (owner included, enforced by Phase 4.3B) is never truncated by the list. */
    @Test
    void aTripAtTheMaximumOf50MembersOwnerIncludedListsAll50() throws Exception {
        UUID owner = insertUser("Owner");
        UUID trip = sqlTrip(owner, "2027-01-01");
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 49; i++) {
            ids.add(insertUser("M" + i));
            addMember(trip, ids.get(i), Instant.parse("2026-01-01T00:00:00Z").plusSeconds(i));
        }

        listMembers(owner, trip).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].userId").value(owner.toString()))
                .andExpect(jsonPath("$.items[49].userId").value(ids.get(48).toString()));
        getTrip(owner, trip).andExpect(jsonPath("$.memberCount").value(50));
    }

    @Test
    void aTripDisplayNameWithAnEmailLookalikeIsJustTextAndTheEmailColumnIsNeverSelected() throws Exception {
        UUID owner = insertUser("Plain");
        UUID trip = sqlTrip(owner, "2027-01-01");
        listMembers(owner, trip).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].email").doesNotExist())
                .andExpect(content().string(not(containsString(owner + "@example.com"))));
    }

    // ---- remove member

    @Test
    void theOwnerRemovesAMemberWhoImmediatelyLosesEveryRouteAndTheCountDrops() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID keep = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);
        addMember(trip, keep);
        getTrip(guest, trip).andExpect(status().isOk());

        removeMember(owner, trip, guest).andExpect(status().isNoContent()).andExpect(content().string(""));

        assertThat(isMember(trip, guest)).isFalse();
        getTrip(guest, trip).andExpect(status().isNotFound());
        listMembers(guest, trip).andExpect(status().isNotFound());
        patchTrip(guest, trip, "{\"name\":\"x\"}").andExpect(status().isNotFound());
        deleteTrip(guest, trip).andExpect(status().isNotFound());
        leave(guest, trip).andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/trips").with(token(guest))).andExpect(jsonPath("$.items.length()").value(0));
        getTrip(owner, trip).andExpect(jsonPath("$.memberCount").value(2));
        getTrip(keep, trip).andExpect(status().isOk());
        listMembers(owner, trip).andExpect(jsonPath("$.items.length()").value(2));
    }

    @Test
    void removeRulesTargetNotAMemberRepeatOwnerTargetMemberCallerAndBadIds() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID other = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);
        addMember(trip, other);

        // target is not a member (never was, or already removed): 404 with a member-specific detail
        removeMember(owner, trip, UUID.randomUUID()).andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("Member not found."));
        removeMember(owner, trip, guest).andExpect(status().isNoContent());
        removeMember(owner, trip, guest).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value("Member not found."));

        // a user that exists but is not in this trip
        UUID stranger = insertUser();
        removeMember(owner, trip, stranger).andExpect(status().isNotFound());

        // the owner cannot be removed, not even by themself
        removeMember(owner, trip, owner).andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.title").value("Conflict"))
                .andExpect(jsonPath("$.detail").value("The trip owner cannot be removed."));
        assertThat(isMember(trip, owner)).isTrue();

        // a MEMBER cannot remove anybody (including themself through this route, or the owner): 403
        for (UUID target : List.of(other, owner, UUID.randomUUID())) {
            removeMember(other, trip, target).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.detail").value("You do not have permission to do this."));
        }
        assertThat(isMember(trip, other)).isTrue();

        // bad ids: generic 400 that does not echo the input
        removeMember(owner, trip, "not-a-uuid").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Invalid user id."))
                .andExpect(content().string(not(containsString("not-a-uuid"))));
        removeMember(owner, "3-3-3-3-3", other).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Invalid trip id."));
        assertThat(isMember(trip, other)).isTrue();
    }

    @Test
    void removingAMemberOfAnotherTripsOwnerDoesNotCrossTrips() throws Exception {
        UUID ownerA = newUser();
        UUID ownerB = newUser();
        UUID guest = insertUser();
        UUID tripA = createdTrip(ownerA);
        UUID tripB = createdTrip(ownerB);
        addMember(tripB, guest);

        // ownerA owns tripA only: addressing tripB's member through tripA does not touch tripB
        removeMember(ownerA, tripA, guest).andExpect(status().isNotFound());
        // and ownerA is an outsider of tripB
        removeMember(ownerA, tripB, guest).andExpect(status().isNotFound());

        assertThat(isMember(tripB, guest)).isTrue();
    }

    // ---- leave

    @Test
    void aMemberLeavesAndImmediatelyLosesAccessAndTheOwnerKeepsTheTrip() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);

        leave(guest, trip).andExpect(status().isNoContent()).andExpect(content().string(""));

        getTrip(guest, trip).andExpect(status().isNotFound());
        listMembers(guest, trip).andExpect(status().isNotFound());
        getTrip(owner, trip).andExpect(status().isOk()).andExpect(jsonPath("$.memberCount").value(1));
        assertThat(isMember(trip, guest)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, guest)).isEqualTo(1);
    }

    @Test
    void leaveRulesRepeatIs404OwnerIs409OutsiderAndMissingAre404AndBadIdIs400() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID outsider = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);

        leave(guest, trip).andExpect(status().isNoContent());
        String repeated = bodyOf(leave(guest, trip).andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON)));
        String outsiderBody = bodyOf(leave(outsider, trip).andExpect(status().isNotFound()));
        String missing = bodyOf(leave(outsider, UUID.randomUUID()).andExpect(status().isNotFound()));
        assertThat(repeated).isEqualTo(outsiderBody).isEqualTo(missing);

        leave(owner, trip).andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("The trip owner cannot leave the trip."));
        assertThat(isMember(trip, owner)).isTrue();
        getTrip(owner, trip).andExpect(status().isOk());

        leave(owner, "not-a-uuid").andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Invalid trip id."));
    }

    @Test
    void unauthenticatedRequestsToTheMemberRoutesAre401AndChangeNothing() throws Exception {
        UUID owner = newUser();
        UUID guest = insertUser();
        UUID trip = createdTrip(owner);
        addMember(trip, guest);

        mockMvc.perform(get("/api/v1/trips/" + trip + "/members")).andExpect(status().isUnauthorized());
        mockMvc.perform(delete("/api/v1/trips/" + trip + "/members/" + guest)).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/trips/" + trip + "/leave")).andExpect(status().isUnauthorized());

        assertThat(memberRows(trip)).isEqualTo(2);
    }

    @Test
    void aTokenWithoutAUsableSubjectIs401OnTheMemberRoutes() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        for (var request : List.of(get("/api/v1/trips/" + trip + "/members"), post("/api/v1/trips/" + trip + "/leave"))) {
            mockMvc.perform(request.with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors
                            .jwt().jwt(j -> j.subject("not-a-uuid"))))
                    .andExpect(status().isUnauthorized());
        }
        assertThat(memberRows(trip)).isEqualTo(1);
    }

    // ---- concurrency

    @Test
    void concurrentLeaveAndRemovalOfTheSameMemberYieldExactlyOneSuccessAndNeverA500() throws Exception {
        UUID owner = newUser();
        for (int round = 0; round < 15; round++) {
            UUID guest = insertUser();
            UUID trip = createdTrip(owner);
            addMember(trip, guest);

            List<Callable<Integer>> tasks = List.of(
                    () -> statusOf(leave(guest, trip)),
                    () -> statusOf(removeMember(owner, trip, guest)),
                    () -> statusOf(removeMember(owner, trip, guest)),
                    () -> statusOf(leave(guest, trip)));
            List<Integer> statuses = runTogether(tasks);

            assertThat(statuses.stream().filter(s -> s == 204).count()).as(statuses.toString()).isEqualTo(1);
            assertThat(statuses).allMatch(s -> s == 204 || s == 404, statuses.toString());
            assertThat(isMember(trip, guest)).isFalse();
            assertThat(isMember(trip, owner)).isTrue();
        }
    }

    @Test
    void concurrentRemovalOfDifferentMembersAllSucceed() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        List<UUID> guests = new ArrayList<>();
        List<Callable<Integer>> tasks = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            UUID guest = newMemberOf(trip);
            guests.add(guest);
            tasks.add(i % 2 == 0 ? () -> statusOf(removeMember(owner, trip, guest)) : () -> statusOf(leave(guest, trip)));
        }

        assertThat(runTogether(tasks)).containsOnly(204);

        assertThat(memberRows(trip)).isEqualTo(1);
    }

    @Test
    void readsRacingWithARemovalOnlyEverSeeOkThenNotFoundAndAreNotFoundForeverAfterTheRemovalReturns() throws Exception {
        UUID owner = newUser();
        for (int round = 0; round < 10; round++) {
            UUID guest = insertUser();
            UUID trip = createdTrip(owner);
            addMember(trip, guest);

            List<Callable<List<Integer>>> tasks = new ArrayList<>();
            tasks.add(() -> {
                List<Integer> seen = new ArrayList<>();
                for (int i = 0; i < 25; i++) {
                    seen.add(statusOf(getTrip(guest, trip)));
                }
                return seen;
            });
            tasks.add(() -> List.of(statusOf(removeMember(owner, trip, guest))));
            List<List<Integer>> results = runTogether(tasks);

            assertThat(results.get(1)).containsExactly(204);
            List<Integer> reads = results.get(0);
            assertThat(reads).allMatch(s -> s == 200 || s == 404, reads.toString());
            int firstNotFound = reads.indexOf(404);
            if (firstNotFound >= 0) {
                assertThat(reads.subList(firstNotFound, reads.size())).as("revocation is never undone").containsOnly(404);
            }
            getTrip(guest, trip).andExpect(status().isNotFound()); // after the removal returned: immediately 404
        }
    }

    @Test
    void ownerDeletingTheTripWhileMembersReadAndLeaveNeverProducesAServerError() throws Exception {
        UUID owner = newUser();
        for (int round = 0; round < 10; round++) {
            UUID trip = createdTrip(owner);
            UUID g1 = newMemberOf(trip);
            UUID g2 = newMemberOf(trip);
            UUID g3 = newMemberOf(trip);

            List<Callable<Integer>> tasks = List.of(
                    () -> statusOf(deleteTrip(owner, trip)),
                    () -> statusOf(getTrip(g1, trip)),
                    () -> statusOf(listMembers(g2, trip)),
                    () -> statusOf(leave(g3, trip)),
                    () -> statusOf(removeMember(owner, trip, g1)));
            List<Integer> statuses = runTogether(tasks);

            assertThat(statuses.get(0)).isEqualTo(204);
            assertThat(statuses.get(1)).isIn(200, 404);
            assertThat(statuses.get(2)).isIn(200, 404);
            assertThat(statuses.get(3)).isIn(204, 404);
            assertThat(statuses.get(4)).isIn(204, 404);
            assertThat(tripExists(trip)).isZero();
            assertThat(memberRows(trip)).isZero();
        }
    }

    @Test
    void concurrentPatchDeleteAndRemovalOfOneTripOnlyYieldDocumentedStatuses() throws Exception {
        UUID owner = newUser();
        for (int round = 0; round < 10; round++) {
            UUID trip = createdTrip(owner);
            UUID guest = newMemberOf(trip);

            List<Callable<Integer>> tasks = new ArrayList<>();
            for (int i = 0; i < 3; i++) {
                String name = "P" + i;
                tasks.add(() -> statusOf(patchTrip(owner, trip, "{\"name\":\"" + name + "\"}")));
            }
            tasks.add(() -> statusOf(patchTrip(guest, trip, "{\"name\":\"member\"}")));
            tasks.add(() -> statusOf(removeMember(owner, trip, guest)));
            tasks.add(() -> statusOf(deleteTrip(owner, trip)));
            List<Integer> statuses = runTogether(tasks);

            assertThat(statuses.subList(0, 3)).allMatch(s -> s == 200 || s == 404, statuses.toString());
            assertThat(statuses.get(3)).as("member patch").isIn(403, 404);
            assertThat(statuses.get(4)).as("remove").isIn(204, 404);
            assertThat(statuses.get(5)).as("delete").isEqualTo(204);
            assertThat(tripExists(trip)).isZero();
        }
    }

    @Test
    void concurrentLeavesOfManyMembersAndPatchesOfTheOwnerNeverFail() throws Exception {
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        List<Callable<Integer>> tasks = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            UUID guest = newMemberOf(trip);
            tasks.add(() -> statusOf(leave(guest, trip)));
            String name = "N" + i;
            tasks.add(() -> statusOf(patchTrip(owner, trip, "{\"name\":\"" + name + "\"}")));
        }

        assertThat(runTogether(tasks)).allMatch(s -> s == 204 || s == 200);

        assertThat(memberRows(trip)).isEqualTo(1);
        assertThat(tripExists(trip)).isEqualTo(1);
    }
}
