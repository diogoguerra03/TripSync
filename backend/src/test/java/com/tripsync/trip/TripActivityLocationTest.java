package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import tools.jackson.databind.JsonNode;

/** Phase 6.2: the location of an activity through the HTTP API against real PostgreSQL. */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripActivityLocationTest extends TripActivityTestSupport {

    private static final String TOWER = "\"place\":{\"latitude\":38.6915841234,\"longitude\":-9.215977,"
            + "\"source\":\"GEOAPIFY\",\"placeId\":\"abc123\",\"attribution\":\"GeoNames (CC BY 4.0)\"}";
    private static final String MARKET = "\"place\":{\"latitude\":38.7067,\"longitude\":-9.1459,"
            + "\"source\":\"GEOAPIFY\"}";
    private static final String TEXT = "\"locationName\":\"Tower\",\"address\":\"Av. Brasilia\"";

    private JsonNode towered(Party p) throws Exception {
        return created(p.owner(), p.trip(), titled("Visit", TEXT, TOWER));
    }

    private JsonNode patched(UUID user, Party p, UUID activity, int version, String members) throws Exception {
        return body(patchActivity(user, p.trip(), activity, "{\"version\":" + version + "," + members + "}")
                .andExpect(status().isOk()));
    }

    private JsonNode listed(Party p, UUID activity) throws Exception {
        for (JsonNode item : body(listActivities(p.owner(), p.trip()).andExpect(status().isOk())).get("items")) {
            if (id(item).equals(activity)) {
                return item;
            }
        }
        throw new AssertionError("not listed");
    }

    /** The five location columns as stored. */
    private Map<String, Object> stored(UUID activity) {
        Map<String, Object> row = activityRow(activity);
        Map<String, Object> place = new LinkedHashMap<>();
        for (String column : new String[] {"latitude", "longitude", "location_source", "place_id",
            "place_attribution"}) {
            place.put(column, row.get(column));
        }
        return place;
    }

    private static void assertTower(JsonNode activity) {
        JsonNode place = activity.get("place");
        assertThat(place.propertyNames())
                .containsExactlyInAnyOrder("latitude", "longitude", "source", "placeId", "attribution");
        assertThat(place.get("latitude").doubleValue()).isEqualTo(38.691584);
        assertThat(place.get("longitude").doubleValue()).isEqualTo(-9.215977);
        assertThat(place.get("source").asString()).isEqualTo("GEOAPIFY");
        assertThat(place.get("placeId").asString()).isEqualTo("abc123");
        assertThat(place.get("attribution").asString()).isEqualTo("GeoNames (CC BY 4.0)");
    }

    @Test
    void aPlaceIsStoredRoundedAndReturnedByCreationAndList() throws Exception {
        Party p = party();

        JsonNode activity = created(p.member(), p.trip(), titled("Visit", TEXT, TOWER));

        assertTower(activity);
        assertTower(listed(p, id(activity)));
        assertThat(stored(id(activity))).containsEntry("latitude", 38.691584).containsEntry("longitude", -9.215977)
                .containsEntry("location_source", "GEOAPIFY").containsEntry("place_id", "abc123")
                .containsEntry("place_attribution", "GeoNames (CC BY 4.0)");
    }

    @Test
    void aManualActivityHasANullPlaceAndAnInvalidOneStoresNothing() throws Exception {
        Party p = party();
        JsonNode manual = created(p.owner(), p.trip(), titled("Idea", TEXT));
        assertThat(manual.has("place")).isTrue();
        assertThat(manual.get("place").isNull()).isTrue();
        assertThat(stored(id(manual)).values()).containsOnlyNulls();

        createActivity(p.owner(), p.trip(), titled("t", "\"place\":{\"latitude\":1,\"source\":\"GEOAPIFY\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("place.longitude"));
        patchActivity(p.owner(), p.trip(), id(manual), "{\"version\":0,\"place\":{\"latitude\":1}}")
                .andExpect(status().isBadRequest());

        assertThat(activityCount(p.trip())).isOne();
        assertThat(activityRow(id(manual))).containsEntry("version", 0);
    }

    @Test
    void theUpdateStatementAddsReplacesAndClearsEveryColumnAndCountsAVersionEachTime() throws Exception {
        Party p = party();
        UUID activity = id(created(p.owner(), p.trip(), titled("Visit", TEXT)));

        JsonNode added = patched(p.owner(), p, activity, 0, TOWER);
        assertTower(added);
        assertThat(added.get("version").intValue()).isOne();

        JsonNode replaced = patched(p.member(), p, activity, 1, MARKET);
        assertThat(replaced.get("version").intValue()).isEqualTo(2);
        for (JsonNode place : new JsonNode[] {replaced.get("place"), listed(p, activity).get("place")}) {
            // Present as null, never omitted: clients tell a missing key from an empty one.
            assertThat(place.propertyNames())
                    .containsExactlyInAnyOrder("latitude", "longitude", "source", "placeId", "attribution");
            assertThat(place.get("placeId").isNull()).isTrue();
            assertThat(place.get("attribution").isNull()).isTrue();
        }
        assertThat(stored(activity)).containsEntry("latitude", 38.7067).containsEntry("longitude", -9.1459)
                .containsEntry("location_source", "GEOAPIFY").containsEntry("place_id", null)
                .containsEntry("place_attribution", null);

        JsonNode cleared = patched(p.owner(), p, activity, 2, "\"place\":null");
        assertThat(cleared.get("version").intValue()).isEqualTo(3);
        assertThat(cleared.get("place").isNull()).isTrue();
        assertThat(cleared.get("locationName").asString()).isEqualTo("Tower");
        assertThat(cleared.get("address").asString()).isEqualTo("Av. Brasilia");
        assertThat(stored(activity).values()).containsOnlyNulls();
    }

    @Test
    void aPartialPlaceIsRefusedNotMergedWithTheStoredOne() throws Exception {
        Party p = party();
        UUID activity = id(towered(p));
        Map<String, Object> before = activityRow(activity);

        patchActivity(p.owner(), p.trip(), activity, "{\"version\":0,\"place\":{\"latitude\":1}}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("place.longitude"))
                .andExpect(jsonPath("$.errors[1].field").value("place.source"));

        assertThat(activityRow(activity)).isEqualTo(before);
    }

    @Test
    void resubmittingTheSamePlaceOrAddressWritesNothing() throws Exception {
        Party p = party();
        UUID activity = id(towered(p));
        Map<String, Object> before = activityRow(activity);

        for (String same : new String[] {TOWER, TOWER + "," + TEXT, "\"address\":\"  Av. Brasilia \""}) {
            JsonNode result = patched(p.owner(), p, activity, 0, same);
            assertTower(result);
            assertThat(result.get("version").intValue()).isZero();
        }
        assertThat(activityRow(activity)).isEqualTo(before);

        UUID manual = id(created(p.owner(), p.trip(), titled("Idea")));
        Map<String, Object> bare = activityRow(manual);
        patched(p.owner(), p, manual, 0, "\"place\":null");
        assertThat(activityRow(manual)).isEqualTo(bare);
    }

    @Test
    void aStaleVersionIsAConflictAndLeavesThePlaceAlone() throws Exception {
        Party p = party();
        UUID activity = id(towered(p));
        patched(p.member(), p, activity, 0, "\"title\":\"Renamed\"");
        Map<String, Object> before = activityRow(activity);

        for (String members : new String[] {"\"place\":null", MARKET, "\"address\":\"New\"", TOWER}) {
            patchActivity(p.owner(), p.trip(), activity, "{\"version\":0," + members + "}")
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("activity_changed"));
        }
        assertThat(activityRow(activity)).isEqualTo(before);
    }

    @Test
    void renamingSchedulingAndStatusKeepThePlaceAndANewAddressDropsIt() throws Exception {
        Party p = party();
        UUID activity = id(towered(p));

        // What a client that knows nothing of places sends keeps it.
        assertTower(patched(p.owner(), p, activity, 0, "\"locationName\":\"Meet here\""));
        assertTower(patched(p.owner(), p, activity, 1, "\"date\":\"2027-05-03\",\"startTime\":\"10:00\""));
        assertTower(patched(p.owner(), p, activity, 2, "\"status\":\"CANCELLED\""));
        assertTower(patched(p.owner(), p, activity, 3,
                "\"title\":\"t\",\"description\":\"d\",\"category\":\"NATURE\""));

        JsonNode moved = patched(p.owner(), p, activity, 4, "\"address\":\"Rua Augusta 24\"");

        assertThat(moved.get("place").isNull()).isTrue();
        assertThat(moved.get("version").intValue()).isEqualTo(5);
        assertThat(stored(activity).values()).containsOnlyNulls();
    }

    @Test
    void aNewAddressWithItsPlaceKeepsThatPlaceAndEmptyingBothTextsDropsIt() throws Exception {
        Party p = party();
        UUID activity = id(towered(p));

        JsonNode replaced = patched(p.owner(), p, activity, 0, "\"address\":\"Av. 24 de Julho\"," + MARKET);
        assertThat(replaced.get("place").get("latitude").doubleValue()).isEqualTo(38.7067);

        JsonNode emptied = patched(p.owner(), p, activity, 1, "\"locationName\":null,\"address\":\"\"");
        assertThat(emptied.get("place").isNull()).isTrue();
        assertThat(stored(activity).values()).containsOnlyNulls();
    }

    @Test
    void theSamePlaceMayBeUsedTwiceAndReorderingTouchesNeitherPlaceNorVersion() throws Exception {
        Party p = party();
        UUID first = id(created(p.owner(), p.trip(), titled("a", TOWER)));
        UUID second = id(created(p.owner(), p.trip(), titled("b", TOWER)));
        Map<String, Object> before = activityRow(first);

        reorder(p.member(), p.trip(), order(null, second, first)).andExpect(status().isNoContent());

        Map<String, Object> after = activityRow(first);
        assertThat(after).containsEntry("position", 1);
        after.put("position", before.get("position"));
        assertThat(after).isEqualTo(before);
        assertTower(listed(p, second));
    }

    @Test
    void outsidersAndRemovedMembersNeitherReadNorChangeAPlace() throws Exception {
        Party p = party();
        UUID activity = id(towered(p));
        UUID outsider = insertUser("Eve");
        removeMember(p.owner(), p.trip(), p.member()).andExpect(status().isNoContent());
        Map<String, Object> before = activityRow(activity);

        for (UUID stranger : new UUID[] {outsider, p.member()}) {
            String unknownTrip = bodyText(listActivities(stranger, UUID.randomUUID()).andExpect(status().isNotFound()));
            String known = bodyText(listActivities(stranger, p.trip()).andExpect(status().isNotFound()));
            assertThat(known).doesNotContain("latitude", "abc123", "38.69");
            assertThat(JSON.readTree(known).get("detail")).isEqualTo(JSON.readTree(unknownTrip).get("detail"));
            createActivity(stranger, p.trip(), titled("x", TOWER)).andExpect(status().isNotFound());
            // A place that would be refused is not even looked at.
            patchActivity(stranger, p.trip(), activity, "{\"version\":0,\"place\":{\"latitude\":999}}")
                    .andExpect(status().isNotFound());
            patchActivity(stranger, p.trip(), activity, "{\"version\":0,\"place\":null}")
                    .andExpect(status().isNotFound());
        }
        assertThat(activityRow(activity)).isEqualTo(before);
        assertThat(activityCount(p.trip())).isOne();
    }

    @Test
    void thePlaceSurvivesTransferAndItsAuthorLeavingAndGoesWithTheTrip() throws Exception {
        Party p = party();
        UUID activity = id(created(p.owner(), p.trip(), titled("Visit", TEXT, TOWER)));
        Map<String, Object> before = stored(activity);

        mockMvc.perform(post("/api/v1/trips/" + p.trip() + "/ownership").with(token(p.owner()))
                .contentType(MediaType.APPLICATION_JSON).content("{\"userId\":\"" + p.member() + "\"}"))
                .andExpect(status().isNoContent());
        leave(p.owner(), p.trip()).andExpect(status().isNoContent());

        assertThat(stored(activity)).isEqualTo(before);
        JsonNode seen = body(listActivities(p.member(), p.trip()).andExpect(status().isOk())).get("items").get(0);
        assertTower(seen);

        deleteTrip(p.member(), p.trip()).andExpect(status().isNoContent());
        assertThat(activityCount(p.trip())).isZero();
    }
}
