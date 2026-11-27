package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import jakarta.persistence.EntityManagerFactory;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/** Phase 5.3: activity CRUD through the HTTP API against real PostgreSQL. */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripActivityApiTest extends TripActivityTestSupport {

    @Autowired
    EntityManagerFactory entityManagers;

    private static final String ON_2ND = "\"date\":\"2027-05-02\"";

    private static String at(String time) {
        return "\"startTime\":\"" + time + "\"";
    }

    // ---- creation

    @Test
    void aTitleAloneMakesAnUnscheduledActivityWithDefaultsAndServerFields() throws Exception {
        Party p = party();

        ResultActions result = createActivity(p.member(), p.trip(), titled("Idea"));

        JsonNode a = body(result.andExpect(status().isCreated()));
        result.andExpect(header().string("Location", url(p.trip()) + "/" + id(a)));
        assertThat(a.propertyNames()).containsExactlyInAnyOrder("id", "tripId", "title", "description", "category",
                "date", "startTime", "endTime", "locationName", "address", "place", "status", "position", "version",
                "createdBy", "createdAt", "updatedAt");
        assertThat(a.get("tripId").asString()).isEqualTo(p.trip().toString());
        assertThat(a.get("category").asString()).isEqualTo("OTHER");
        assertThat(a.get("status").asString()).isEqualTo("PLANNED");
        assertThat(a.get("version").intValue()).isZero();
        assertThat(a.get("position").intValue()).isZero();
        for (String empty : List.of("description", "date", "startTime", "endTime", "locationName", "address",
                "place")) {
            assertThat(a.get(empty).isNull()).as(empty).isTrue();
        }
        assertThat(a.get("createdBy").propertyNames()).containsExactlyInAnyOrder("userId", "displayName");
        assertThat(a.get("createdBy").get("userId").asString()).isEqualTo(p.member().toString());
        assertThat(a.get("createdBy").get("displayName").asString()).isEqualTo("Bea");
        assertThat(a.get("createdAt").asString()).isEqualTo(a.get("updatedAt").asString()).endsWith("Z");
        assertThat(a.toString()).doesNotContain("@example.com");
    }

    @Test
    void everyPropertyIsStoredNormalisedAndServerFieldsCannotBeSet() throws Exception {
        Party p = party();
        UUID forged = UUID.randomUUID();

        JsonNode a = created(p.owner(), p.trip(), "{\"title\":\"\\u00A0 Dinner \",\"description\":\" a\\r\\nb \","
                + "\"category\":\"FOOD_AND_DRINK\",\"date\":\"2027-05-07\",\"startTime\":\"23:00\","
                + "\"endTime\":\"01:30\",\"locationName\":\"  Trattoria \",\"address\":\"   \","
                + "\"status\":\"COMPLETED\",\"id\":\"" + forged + "\",\"tripId\":\"" + forged + "\","
                + "\"createdBy\":{\"userId\":\"" + p.member() + "\"},\"position\":99,\"version\":7,"
                + "\"createdAt\":\"2000-01-01T00:00:00Z\",\"updatedAt\":\"2000-01-01T00:00:00Z\"}");

        assertThat(a.get("title").asString()).isEqualTo("Dinner");
        assertThat(a.get("description").asString()).isEqualTo("a\nb");
        assertThat(a.get("category").asString()).isEqualTo("FOOD_AND_DRINK");
        assertThat(a.get("date").asString()).isEqualTo("2027-05-07");
        assertThat(a.get("startTime").asString()).isEqualTo("23:00");
        assertThat(a.get("endTime").asString()).isEqualTo("01:30"); // the next day
        assertThat(a.get("locationName").asString()).isEqualTo("Trattoria");
        assertThat(a.get("address").isNull()).isTrue();
        assertThat(a.get("status").asString()).isEqualTo("COMPLETED");
        assertThat(id(a)).isNotEqualTo(forged);
        assertThat(a.get("tripId").asString()).isEqualTo(p.trip().toString());
        assertThat(a.get("createdBy").get("userId").asString()).isEqualTo(p.owner().toString());
        assertThat(a.get("position").intValue()).isZero();
        assertThat(a.get("version").intValue()).isZero();
        assertThat(a.get("createdAt").asString()).doesNotStartWith("2000");
        assertThat(a.get("updatedAt").asString()).doesNotStartWith("2000");
    }

    @Test
    void positionsAppendPerDayAndPerBacklogAndTimedAndUntimedShareTheDay() throws Exception {
        Party p = party();
        assertThat(created(p.owner(), p.trip(), titled("u0")).get("position").intValue()).isZero();
        assertThat(created(p.owner(), p.trip(), titled("d0", ON_2ND)).get("position").intValue()).isZero();
        assertThat(created(p.owner(), p.trip(), titled("d1", ON_2ND, at("09:00"))).get("position").intValue())
                .isEqualTo(1);
        assertThat(created(p.owner(), p.trip(), titled("u1")).get("position").intValue()).isEqualTo(1);
        assertThat(created(p.owner(), p.trip(), titled("other", "\"date\":\"2027-05-03\"")).get("position")
                .intValue()).isZero();
        // Another trip's activities on the same day and in its backlog do not count.
        Party second = party();
        assertThat(created(second.owner(), second.trip(), titled("d", ON_2ND)).get("position").intValue()).isZero();
        assertThat(created(second.owner(), second.trip(), titled("u")).get("position").intValue()).isZero();
    }

    @Test
    void invalidResultingActivitiesAreRefusedNamingTheFieldAndStoreNothing() throws Exception {
        Party p = party();
        Map<String, String> cases = Map.ofEntries(
                Map.entry("{}", "title"),
                Map.entry("{\"title\":\"  \"}", "title"),
                Map.entry("{\"title\":null}", "title"),
                Map.entry(titled("x".repeat(101)), "title"),
                Map.entry(titled("t", "\"description\":\"" + "d".repeat(2001) + "\""), "description"),
                Map.entry(titled("t", "\"locationName\":\"" + "l".repeat(101) + "\""), "locationName"),
                Map.entry(titled("t", "\"address\":\"" + "a".repeat(301) + "\""), "address"),
                Map.entry(titled("t", "\"description\":\"a\\u0000b\""), "description"),
                Map.entry(titled("t", "\"category\":\"FOOD\""), "category"),
                Map.entry(titled("t", "\"status\":\"DONE\""), "status"),
                Map.entry(titled("t", "\"date\":\"2027-02-30\""), "date"),
                Map.entry(titled("t", "\"date\":\"2027-04-30\""), "date"),
                Map.entry(titled("t", "\"date\":\"2027-05-08\""), "date"),
                Map.entry(titled("t", at("10:00")), "startTime"),
                Map.entry(titled("t", ON_2ND, "\"endTime\":\"10:00\""), "endTime"),
                Map.entry(titled("t", ON_2ND, at("10:00"), "\"endTime\":\"10:00\""), "endTime"),
                Map.entry(titled("t", ON_2ND, at("24:00")), "startTime"),
                Map.entry(titled("t", ON_2ND, at("10:00:00")), "startTime"));
        for (var refused : cases.entrySet()) {
            createActivity(p.member(), p.trip(), refused.getKey())
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Validation failed."))
                    .andExpect(jsonPath("$.errors[0].field").value(refused.getValue()));
        }
        assertThat(activityCount(p.trip())).isZero();
        // Limits are inclusive, the trip's first and last day count, overlaps are fine.
        created(p.member(), p.trip(), titled("x".repeat(100), "\"description\":\"" + "d".repeat(2000) + "\"",
                "\"locationName\":\"" + "l".repeat(100) + "\"", "\"address\":\"" + "a".repeat(300) + "\"",
                "\"date\":\"2027-05-01\"", at("00:00"), "\"endTime\":\"23:59\""));
        created(p.member(), p.trip(), titled("overlap", "\"date\":\"2027-05-01\"", at("00:00")));
        created(p.member(), p.trip(), titled("last day", "\"date\":\"2027-05-07\""));
    }

    @Test
    void theLimitCountsEveryActivityAndFreesAgainOnDeletion() throws Exception {
        Party p = party();
        seedActivities(p, 499);

        JsonNode last = created(p.member(), p.trip(), titled("500th", ON_2ND));
        createActivity(p.owner(), p.trip(), titled("501st"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("activity_limit_reached"));
        assertThat(activityCount(p.trip())).isEqualTo(500);
        assertThat(body(listActivities(p.member(), p.trip()).andExpect(status().isOk())).get("items").size())
                .isEqualTo(500);
        // Editing at the limit is fine, and a deletion makes room.
        patchActivity(p.member(), p.trip(), id(last), "{\"version\":0,\"title\":\"edited\"}").andExpect(status().isOk());
        deleteActivity(p.member(), p.trip(), id(last)).andExpect(status().isNoContent());
        createActivity(p.owner(), p.trip(), titled("again")).andExpect(status().isCreated());
        // Another trip has its own count.
        Party other = party();
        createActivity(other.owner(), other.trip(), titled("first")).andExpect(status().isCreated());
    }

    // ---- authorization and privacy

    @Test
    void ownerAndMemberMayDoEverythingToEachOthersActivities() throws Exception {
        Party p = party();
        JsonNode owners = created(p.owner(), p.trip(), titled("by owner"));
        JsonNode members = created(p.member(), p.trip(), titled("by member"));

        patchActivity(p.member(), p.trip(), id(owners), "{\"version\":0,\"status\":\"CANCELLED\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.createdBy.userId").value(p.owner().toString()));
        patchActivity(p.owner(), p.trip(), id(members), "{\"version\":0,\"title\":\"renamed\"}")
                .andExpect(status().isOk());
        assertThat(titles(p.member(), p.trip())).containsExactly("by owner", "renamed");
        deleteActivity(p.member(), p.trip(), id(owners)).andExpect(status().isNoContent());
        deleteActivity(p.owner(), p.trip(), id(members)).andExpect(status().isNoContent());
        assertThat(titles(p.owner(), p.trip())).isEmpty();
    }

    /** Every route, with good and bad bodies: an outsider cannot tell a real trip from a missing one. */
    @Test
    void aNonMemberGetsTheMissingTrip404OnEveryRouteWhateverTheBodyOrTheActivity() throws Exception {
        Party p = party();
        UUID real = id(created(p.owner(), p.trip(), titled("secret")));
        UUID stranger = insertUser();
        var before = activityRow(real);
        // "instance" is the request's own path; everything else must be identical.
        JsonNode missing = withoutInstance(listActivities(stranger, UUID.randomUUID()).andExpect(status().isNotFound()));
        assertThat(missing.toString()).contains("Trip not found.").doesNotContain("errors", "code");

        for (UUID trip : new UUID[] {p.trip(), UUID.randomUUID()}) {
            List<ResultActions> refused = new ArrayList<>();
            refused.add(listActivities(stranger, trip));
            for (String json : new String[] {titled("x"), "{", "{}", "", "{\"title\":5}", "x".repeat(70_000)}) {
                refused.add(createActivity(stranger, trip, json));
                for (UUID activity : new UUID[] {real, UUID.randomUUID()}) {
                    refused.add(patchActivity(stranger, trip, activity, json));
                    refused.add(patchActivity(stranger, trip, activity, "{\"version\":9,\"title\":\"x\"}"));
                }
            }
            refused.add(deleteActivity(stranger, trip, real));
            refused.add(deleteActivity(stranger, trip, UUID.randomUUID()));
            for (ResultActions result : refused) {
                assertThat(withoutInstance(result.andExpect(status().isNotFound()))).isEqualTo(missing);
            }
        }
        assertThat(activityRow(real)).isEqualTo(before);
        assertThat(activityCount(p.trip())).isEqualTo(1);
    }

    private static JsonNode withoutInstance(ResultActions result) throws Exception {
        tools.jackson.databind.node.ObjectNode problem = (tools.jackson.databind.node.ObjectNode) body(result);
        problem.remove("instance");
        return problem;
    }

    @Test
    void anActivityIsOnlyReachableThroughItsOwnTrip() throws Exception {
        Party p = party();
        Party other = party();
        addMember(other.trip(), p.member()); // a member of both trips
        UUID theirs = id(created(other.owner(), other.trip(), titled("elsewhere")));
        var before = activityRow(theirs);

        String unknown = bodyText(deleteActivity(p.member(), p.trip(), UUID.randomUUID())
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("activity_not_found")));
        for (ResultActions result : List.of(
                patchActivity(p.member(), p.trip(), theirs, "{\"version\":0,\"title\":\"x\"}"),
                patchActivity(p.member(), p.trip(), theirs, "{\"version\":5,\"title\":\"x\"}"),
                deleteActivity(p.member(), p.trip(), theirs))) {
            result.andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("activity_not_found"));
        }
        assertThat(unknown).contains("Activity not found.");
        assertThat(activityRow(theirs)).isEqualTo(before);
        assertThat(titles(p.member(), p.trip())).isEmpty();
    }

    @Test
    void removedAndDepartedMembersLoseAccessAndTheirAuthorshipStaysVisible() throws Exception {
        Party p = party();
        UUID leaver = insertUser("Cal");
        addMember(p.trip(), leaver);
        UUID byMember = id(created(p.member(), p.trip(), titled("removed's")));
        created(leaver, p.trip(), titled("leaver's"));

        removeMember(p.owner(), p.trip(), p.member()).andExpect(status().isNoContent());
        leave(leaver, p.trip()).andExpect(status().isNoContent());

        for (UUID gone : new UUID[] {p.member(), leaver}) {
            listActivities(gone, p.trip()).andExpect(status().isNotFound());
            createActivity(gone, p.trip(), titled("x")).andExpect(status().isNotFound());
            patchActivity(gone, p.trip(), byMember, "{\"version\":0,\"title\":\"x\"}").andExpect(status().isNotFound());
            deleteActivity(gone, p.trip(), byMember).andExpect(status().isNotFound());
        }
        JsonNode items = body(listActivities(p.owner(), p.trip())).get("items");
        assertThat(items.get(0).get("createdBy").get("displayName").asString()).isEqualTo("Bea");
        assertThat(items.get(1).get("createdBy").get("displayName").asString()).isEqualTo("Cal");
        assertThat(items.toString()).doesNotContain("@example.com", "email");
        patchActivity(p.owner(), p.trip(), byMember, "{\"version\":0,\"title\":\"still editable\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.createdBy.displayName").value("Bea"));
    }

    @Test
    void anOwnershipTransferChangesNoActivityPermission() throws Exception {
        Party p = party();
        UUID activity = id(created(p.owner(), p.trip(), titled("before")));

        mockMvc.perform(post("/api/v1/trips/" + p.trip() + "/ownership").with(token(p.owner()))
                .contentType(MediaType.APPLICATION_JSON).content("{\"userId\":\"" + p.member() + "\"}"))
                .andExpect(status().isNoContent());

        patchActivity(p.owner(), p.trip(), activity, "{\"version\":0,\"title\":\"former owner\"}")
                .andExpect(status().isOk());
        patchActivity(p.member(), p.trip(), activity, "{\"version\":1,\"title\":\"new owner\"}")
                .andExpect(status().isOk());
        createActivity(p.owner(), p.trip(), titled("more")).andExpect(status().isCreated());
        listActivities(p.owner(), p.trip()).andExpect(status().isOk());
    }

    @Test
    void unauthenticatedRequestsAre401AndChangeNothing() throws Exception {
        Party p = party();
        UUID activity = id(created(p.owner(), p.trip(), titled("a")));

        for (var request : List.of(get(url(p.trip())),
                post(url(p.trip())).contentType(MediaType.APPLICATION_JSON).content(titled("x")),
                patch(url(p.trip()) + "/" + activity).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":0,\"title\":\"x\"}"),
                delete(url(p.trip()) + "/" + activity))) {
            mockMvc.perform(request).andExpect(status().isUnauthorized());
        }
        assertThat(activityCount(p.trip())).isEqualTo(1);
    }

    // ---- partial updates and versions

    private UUID scheduled(Party p) throws Exception {
        return id(created(p.owner(), p.trip(), titled("Dinner", ON_2ND, at("19:00"), "\"endTime\":\"21:00\"",
                "\"description\":\"d\"", "\"locationName\":\"l\"", "\"address\":\"a\"",
                "\"category\":\"FOOD_AND_DRINK\"")));
    }

    @Test
    void absentKeepsAndNullClearsAndEachChangeMovesTheVersionAndUpdatedAt() throws Exception {
        Party p = party();
        UUID id = scheduled(p);
        Timestamp created = (Timestamp) activityRow(id).get("updated_at");

        JsonNode renamed = body(patchActivity(p.member(), p.trip(), id, "{\"version\":0,\"title\":\"Supper\"}")
                .andExpect(status().isOk()));

        assertThat(renamed.get("title").asString()).isEqualTo("Supper");
        assertThat(renamed.get("version").intValue()).isEqualTo(1);
        for (var kept : Map.of("description", "d", "locationName", "l", "address", "a", "date", "2027-05-02",
                "startTime", "19:00", "endTime", "21:00", "category", "FOOD_AND_DRINK").entrySet()) {
            assertThat(renamed.get(kept.getKey()).asString()).as(kept.getKey()).isEqualTo(kept.getValue());
        }
        assertThat((Timestamp) activityRow(id).get("updated_at")).isAfter(created);
        assertThat((Timestamp) activityRow(id).get("created_at")).isEqualTo(created);

        JsonNode cleared = body(patchActivity(p.member(), p.trip(), id, "{\"version\":1,\"description\":null,"
                + "\"locationName\":\"  \",\"address\":null,\"endTime\":null}").andExpect(status().isOk()));

        assertThat(cleared.get("version").intValue()).isEqualTo(2);
        for (String empty : List.of("description", "locationName", "address", "endTime")) {
            assertThat(cleared.get(empty).isNull()).as(empty).isTrue();
        }
        assertThat(cleared.get("startTime").asString()).isEqualTo("19:00");
        assertThat(cleared.get("updatedAt").asString()).isNotEqualTo(renamed.get("updatedAt").asString());

        // Unschedule completely: every null column goes through the update statement.
        JsonNode unscheduled = body(patchActivity(p.member(), p.trip(), id,
                "{\"version\":2,\"date\":null,\"startTime\":null}").andExpect(status().isOk()));
        assertThat(unscheduled.get("date").isNull()).isTrue();
        assertThat(unscheduled.get("startTime").isNull()).isTrue();
        assertThat(activityRow(id).get("activity_date")).isNull();
    }

    @Test
    void everyEditablePropertyCanBeChangedToANewValue() throws Exception {
        Party p = party();
        UUID id = scheduled(p);

        JsonNode changed = body(patchActivity(p.member(), p.trip(), id, "{\"version\":0,\"title\":\"New title\","
                + "\"description\":\"new notes\",\"category\":\"NATURE\",\"date\":\"2027-05-04\","
                + "\"startTime\":\"08:15\",\"endTime\":\"09:45\",\"locationName\":\"new place\","
                + "\"address\":\"new address\",\"status\":\"CANCELLED\"}").andExpect(status().isOk()));

        Map<String, String> expected = Map.of("title", "New title", "description", "new notes", "category", "NATURE",
                "date", "2027-05-04", "startTime", "08:15", "endTime", "09:45", "locationName", "new place",
                "address", "new address", "status", "CANCELLED");
        expected.forEach((field, value) -> assertThat(changed.get(field).asString()).as(field).isEqualTo(value));
        assertThat(body(listActivities(p.owner(), p.trip())).get("items").get(0)).isEqualTo(changed);
        assertThat(jdbc.queryForMap("SELECT title, description, category, activity_date::text AS date, "
                + "start_time::text AS starts, end_time::text AS ends, location_name, address, status, version "
                + "FROM activities WHERE id = ?", id).values().stream().map(String::valueOf))
                .containsExactly("New title", "new notes", "NATURE", "2027-05-04", "08:15:00", "09:45:00",
                        "new place", "new address", "CANCELLED", "1");
    }

    @Test
    void theResultingActivityIsValidatedAndNothingIsDroppedSilently() throws Exception {
        Party p = party();
        UUID id = scheduled(p);
        var before = activityRow(id);
        Map<String, String> cases = Map.of(
                "\"date\":null", "startTime",
                "\"date\":null,\"startTime\":null", "endTime",
                "\"startTime\":null", "endTime",
                "\"endTime\":\"19:00\"", "endTime",
                "\"startTime\":\"21:00\"", "endTime",
                "\"title\":null", "title",
                "\"title\":\" \"", "title",
                "\"category\":null", "category",
                "\"status\":null", "status",
                "\"date\":\"2027-05-08\"", "date");
        for (var refused : cases.entrySet()) {
            patchActivity(p.owner(), p.trip(), id, "{\"version\":0," + refused.getKey() + "}")
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.errors[0].field").value(refused.getValue()));
        }
        assertThat(activityRow(id)).isEqualTo(before);
        // Overnight is valid.
        patchActivity(p.owner(), p.trip(), id, "{\"version\":0,\"endTime\":\"01:00\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.endTime").value("01:00"));
    }

    @Test
    void aStaleVersionIsRefusedBeforeValidationAndWritesNothing() throws Exception {
        Party p = party();
        UUID id = scheduled(p);
        patchActivity(p.owner(), p.trip(), id, "{\"version\":0,\"title\":\"first\"}").andExpect(status().isOk());
        var after = activityRow(id);

        for (String change : new String[] {"\"title\":\"second\"", "\"title\":\"first\"", "\"date\":null",
                "\"title\":\"\""}) {
            for (int stale : new int[] {0, 2}) {
                patchActivity(p.member(), p.trip(), id, "{\"version\":" + stale + "," + change + "}")
                        .andExpect(status().isConflict())
                        .andExpect(jsonPath("$.code").value("activity_changed"));
            }
        }
        assertThat(activityRow(id)).isEqualTo(after);
    }

    @Test
    void aChangeThatChangesNothingReturnsTheActivityAndLeavesVersionAndUpdatedAt() throws Exception {
        Party p = party();
        UUID id = scheduled(p);
        var before = activityRow(id);

        for (String same : new String[] {"\"title\":\"Dinner\"", "\"title\":\"\\u00A0Dinner \"",
                "\"description\":\"d\",\"startTime\":\"19:00\",\"date\":\"2027-05-02\",\"status\":\"PLANNED\""}) {
            patchActivity(p.member(), p.trip(), id, "{\"version\":0," + same + "}")
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.version").value(0))
                    .andExpect(jsonPath("$.title").value("Dinner"));
        }
        assertThat(activityRow(id)).isEqualTo(before);

        patchActivity(p.member(), p.trip(), id, "{\"version\":0}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("No fields to update."));
        patchActivity(p.member(), p.trip(), id, "{\"version\":0,\"position\":5,\"nope\":1}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("No fields to update."));
        patchActivity(p.member(), p.trip(), id, "{\"title\":\"x\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("version"));
        assertThat(activityRow(id)).isEqualTo(before);
    }

    @Test
    void aChangeOfDayOrOfBeingTimedMovesTheActivityToTheEndAndOtherChangesKeepItsPlace() throws Exception {
        Party p = party();
        UUID a = id(created(p.owner(), p.trip(), titled("a", ON_2ND)));
        UUID b = id(created(p.owner(), p.trip(), titled("b", ON_2ND)));
        created(p.owner(), p.trip(), titled("c", ON_2ND));
        created(p.owner(), p.trip(), titled("x", "\"date\":\"2027-05-03\""));
        created(p.owner(), p.trip(), titled("idea"));

        // Same day, same kind: stays.
        moved(p, a, 0, "\"title\":\"a2\",\"date\":\"2027-05-02\"", 0);
        // Gains a time: end of its day. Changes the time: stays. Loses it: end again.
        moved(p, a, 1, at("10:00"), 3);
        moved(p, a, 2, at("11:00"), 3);
        moved(p, a, 3, "\"startTime\":null", 4);
        // Another day: end of that day. To the backlog: end of the backlog. Back: end of the day.
        moved(p, b, 0, "\"date\":\"2027-05-03\"", 1);
        moved(p, b, 1, "\"date\":null", 1);
        moved(p, b, 2, ON_2ND, 5);

        assertThat(titles(p.owner(), p.trip())).containsExactly("c", "a2", "b", "x", "idea");
    }

    private void moved(Party p, UUID id, int version, String change, int expectedPosition) throws Exception {
        patchActivity(p.member(), p.trip(), id, "{\"version\":" + version + "," + change + "}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.position").value(expectedPosition))
                .andExpect(jsonPath("$.version").value(version + 1));
    }

    // ---- listing

    @Test
    void theListIsOrderedByDayThenTimeThenPositionThenIdWithTheBacklogLast() throws Exception {
        Party p = party();
        record Row(String title, String date, String start, int position, String status) {
        }
        List<Row> rows = List.of(
                new Row("idea late", null, null, 5, "PLANNED"),
                new Row("idea early", null, null, 1, "CANCELLED"),
                new Row("3rd untimed", "2027-05-03", null, 0, "PLANNED"),
                new Row("2nd untimed b", "2027-05-02", null, 4, "COMPLETED"),
                new Row("2nd untimed a", "2027-05-02", null, 2, "PLANNED"),
                new Row("2nd 18:00", "2027-05-02", "18:00", 0, "PLANNED"),
                new Row("2nd 09:00 b", "2027-05-02", "09:00", 8, "PLANNED"),
                new Row("2nd 09:00 a", "2027-05-02", "09:00", 3, "CANCELLED"),
                new Row("before the trip", "2020-01-01", null, 0, "PLANNED"),
                new Row("after the trip", "2027-06-01", "08:00", 0, "PLANNED"));
        for (Row row : rows) {
            jdbc.update("INSERT INTO activities (trip_id, title, activity_date, start_time, position, status, "
                    + "created_by) VALUES (?, ?, ?::date, ?::time, ?, ?, ?)", p.trip(), row.title(), row.date(),
                    row.start(), row.position(), row.status(), p.member());
        }
        // Equal time and position: by id.
        String suffix = UUID.randomUUID().toString().substring(8);
        UUID low = UUID.fromString("00000000" + suffix);
        UUID high = UUID.fromString("ffffffff" + suffix);
        for (UUID id : new UUID[] {high, low}) {
            jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, position, created_by) "
                    + "VALUES (?, ?, ?, date '2027-05-04', 0, ?)",
                    id, p.trip(), id.equals(low) ? "tie low" : "tie high", p.owner());
        }

        assertThat(titles(p.member(), p.trip())).containsExactly("before the trip", "2nd 09:00 a", "2nd 09:00 b",
                "2nd 18:00", "2nd untimed a", "2nd untimed b", "3rd untimed", "tie low", "tie high",
                "after the trip", "idea early", "idea late");
        assertThat(body(listActivities(p.member(), p.trip())).get("items").get(1).get("startTime").asString())
                .isEqualTo("09:00");
    }

    @Test
    void aMemberOfATripWithoutActivitiesGetsAnEmptyList() throws Exception {
        Party p = party();

        listActivities(p.member(), p.trip()).andExpect(status().isOk())
                .andExpect(content().json("{\"items\":[]}"));
    }

    @Test
    void theListIsOneStatementWhateverTheNumberOfAuthors() throws Exception {
        Party p = party();
        for (int i = 0; i < 8; i++) {
            UUID author = insertUser("A" + i);
            addMember(p.trip(), author);
            created(author, p.trip(), titled("by " + i));
        }
        Statistics statistics = entityManagers.unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        try {
            statistics.clear();

            listActivities(p.owner(), p.trip()).andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(8));

            assertThat(statistics.getPrepareStatementCount()).isEqualTo(1);
        } finally {
            statistics.setStatisticsEnabled(false);
        }
    }

    // ---- out-of-range dates

    @Test
    void aDateOutsideTheTripIsKeptAndEditableUntilTheRequestChangesIt() throws Exception {
        Party p = party();
        UUID id = scheduled(p);
        patchTrip(p.owner(), p.trip(), "{\"startDate\":\"2027-05-05\"}").andExpect(status().isOk());

        listActivities(p.member(), p.trip()).andExpect(jsonPath("$.items[0].date").value("2027-05-02"));
        moved(p, id, 0, "\"title\":\"still here\"", 0);
        moved(p, id, 1, "\"date\":\"2027-05-02\",\"status\":\"COMPLETED\"", 0); // the same date, sent again
        moved(p, id, 2, "\"startTime\":\"20:00\"", 0);
        patchActivity(p.member(), p.trip(), id, "{\"version\":3,\"date\":\"2027-05-03\"}")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.errors[0].field").value("date"));
        createActivity(p.member(), p.trip(), titled("new", ON_2ND)).andExpect(status().isBadRequest());
        moved(p, id, 3, "\"date\":\"2027-05-06\"", 0);
        // Once inside again, the old date is no longer allowed.
        patchActivity(p.member(), p.trip(), id, "{\"version\":4,\"date\":\"2027-05-02\"}")
                .andExpect(status().isBadRequest());
    }

    // ---- deletion

    @Test
    void deletingRemovesOnlyThatActivityAndNothingElse() throws Exception {
        Party p = party();
        UUID doomed = id(created(p.owner(), p.trip(), titled("a")));
        UUID kept = id(created(p.owner(), p.trip(), titled("b")));
        var keptRow = activityRow(kept);
        var members = jdbc.queryForList("SELECT * FROM trip_members WHERE trip_id = ? ORDER BY user_id", p.trip());
        var trip = row(p.trip());

        deleteActivity(p.member(), p.trip(), doomed).andExpect(status().isNoContent()).andExpect(content().string(""));
        deleteActivity(p.member(), p.trip(), doomed).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("activity_not_found"));
        patchActivity(p.member(), p.trip(), doomed, "{\"version\":0,\"title\":\"x\"}")
                .andExpect(status().isNotFound());

        assertThat(activityRow(kept)).isEqualTo(keptRow);
        assertThat(jdbc.queryForList("SELECT * FROM trip_members WHERE trip_id = ? ORDER BY user_id", p.trip()))
                .isEqualTo(members);
        assertThat(row(p.trip())).isEqualTo(trip);
    }

    @Test
    void deletingTheTripThroughTheApiTakesItsActivities() throws Exception {
        Party p = party();
        created(p.member(), p.trip(), titled("a"));

        deleteTrip(p.owner(), p.trip()).andExpect(status().isNoContent());

        assertThat(activityCount(p.trip())).isZero();
        listActivities(p.member(), p.trip()).andExpect(status().isNotFound());
    }

    // ---- request limits

    @Test
    void anOversizedBodyIsRefusedAndTheLargestHonestOneIsNot() throws Exception {
        Party p = party();
        String escaped = "\\u00e9".repeat(2000);
        created(p.member(), p.trip(), "{\"title\":\"" + "\\u00e9".repeat(100) + "\",\"description\":\"" + escaped
                + "\",\"locationName\":\"" + "\\u00e9".repeat(100) + "\",\"address\":\"" + "\\u00e9".repeat(300)
                + "\"}");

        for (String bad : new String[] {titled("t", "\"pad\":\"" + "x".repeat(70_000) + "\""),
                "{\"title\":\"a\",\"title\":\"b\"}", titled("a") + " {}", "[]", "\"x\"", "null", ""}) {
            createActivity(p.member(), p.trip(), bad).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Malformed request body."));
        }
        assertThat(activityCount(p.trip())).isEqualTo(1);

        // A valid object padded past the limit still parses when cut: only the size check refuses it.
        String object = titled("padded");
        int limit = 64 * 1024;
        createActivity(p.member(), p.trip(), object + " ".repeat(limit - object.length() + 1))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Malformed request body."));
        createActivity(p.member(), p.trip(), object + " ".repeat(limit - object.length()))
                .andExpect(status().isCreated());
    }
}
