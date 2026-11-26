package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;
import tools.jackson.databind.JsonNode;

/** Manual reordering through the API against real PostgreSQL. */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripActivityOrderTest extends TripActivityTestSupport {

    private static final String DAY = "2027-05-02";

    private UUID add(Party p, String title, String... members) throws Exception {
        return id(created(p.owner(), p.trip(), titled(title, members)));
    }

    private UUID untimed(Party p, String title) throws Exception {
        return add(p, title, "\"date\":\"" + DAY + "\"");
    }

    private UUID timed(Party p, String title, String time) throws Exception {
        return add(p, title, "\"date\":\"" + DAY + "\"", "\"startTime\":\"" + time + "\"");
    }

    /** Every column of every activity of the trip. */
    private List<Map<String, Object>> rows(Party p) {
        return jdbc.queryForList("SELECT * FROM activities WHERE trip_id = ? ORDER BY id", p.trip());
    }

    /** The same without the one column a reorder may write. */
    private List<Map<String, Object>> contents(Party p) {
        List<Map<String, Object>> rows = new ArrayList<>(rows(p));
        rows.forEach(row -> row.remove("position"));
        return rows;
    }

    private int position(UUID activity) {
        return (int) activityRow(activity).get("position");
    }

    @Test
    void ownerAndMemberReorderADayAndTheListFollows() throws Exception {
        Party p = party();
        UUID a = untimed(p, "a");
        UUID b = untimed(p, "b");
        UUID c = untimed(p, "c");
        // Completed and cancelled activities belong to the group like any other.
        jdbc.update("UPDATE activities SET status = 'COMPLETED' WHERE id = ?", b);
        jdbc.update("UPDATE activities SET status = 'CANCELLED' WHERE id = ?", c);

        reorder(p.member(), p.trip(), order(DAY, b, a, c)).andExpect(status().isNoContent())
                .andExpect(content().string(""));
        assertThat(titles(p.owner(), p.trip())).containsExactly("b", "a", "c");

        reorder(p.owner(), p.trip(), order(DAY, c, b, a)).andExpect(status().isNoContent());
        assertThat(titles(p.member(), p.trip())).containsExactly("c", "b", "a");
        assertThat(List.of(position(c), position(b), position(a))).containsExactly(0, 1, 2);
    }

    @Test
    void theBacklogIsReorderedWithANullDate() throws Exception {
        Party p = party();
        UUID a = add(p, "a");
        UUID b = add(p, "b");
        untimed(p, "dated");

        reorder(p.member(), p.trip(), order(null, b, a)).andExpect(status().isNoContent());

        assertThat(titles(p.owner(), p.trip())).containsExactly("dated", "b", "a");
    }

    @Test
    void gapsAreClosedTimedActivitiesAndOtherGroupsStayAndNothingButPositionsIsWritten() throws Exception {
        Party p = party();
        UUID early = timed(p, "early", "09:00");
        UUID a = untimed(p, "a");
        UUID late = timed(p, "late", "18:00");
        UUID b = untimed(p, "b");
        add(p, "idea");
        add(p, "other day", "\"date\":\"2027-05-03\"");
        jdbc.update("UPDATE activities SET position = 7 WHERE id = ?", a);
        jdbc.update("UPDATE activities SET position = 40 WHERE id = ?", b);
        jdbc.update("UPDATE activities SET position = 6 WHERE trip_id = ? AND title IN ('idea', 'other day')",
                p.trip());
        var contents = contents(p);
        Map<UUID, Integer> others = Map.of(early, position(early), late, position(late));

        reorder(p.member(), p.trip(), order(DAY, b, a)).andExpect(status().isNoContent());

        // Not a version, not updated_at, not any other column of any activity.
        assertThat(contents(p)).isEqualTo(contents);
        assertThat(List.of(position(b), position(a))).containsExactly(0, 1);
        others.forEach((id, before) -> assertThat(position(id)).isEqualTo(before));
        assertThat(titles(p.owner(), p.trip()))
                .containsExactly("early", "late", "b", "a", "other day", "idea");
        assertThat(jdbc.queryForList("SELECT position FROM activities WHERE trip_id = ? AND title IN "
                + "('idea', 'other day')", Integer.class, p.trip())).containsExactly(6, 6);

        // The version a client already has is still the current one.
        patchActivity(p.member(), p.trip(), a, "{\"version\":0,\"title\":\"still current\"}")
                .andExpect(status().isOk());
    }

    @Test
    void anOrderThatAlreadyHoldsAndAnEmptyGroupWriteNothing() throws Exception {
        Party p = party();
        UUID a = untimed(p, "a");
        UUID b = untimed(p, "b");
        jdbc.update("UPDATE activities SET position = 5 WHERE id = ?", a);
        jdbc.update("UPDATE activities SET position = 9 WHERE id = ?", b);
        var before = rows(p);

        reorder(p.owner(), p.trip(), order(DAY, a, b)).andExpect(status().isNoContent());
        reorder(p.owner(), p.trip(), order("2027-05-04")).andExpect(status().isNoContent());
        reorder(p.owner(), p.trip(), order(null)).andExpect(status().isNoContent());

        assertThat(rows(p)).isEqualTo(before);
    }

    @Test
    void anythingButExactlyTheGroupIs409AndWritesNothing() throws Exception {
        Party p = party();
        UUID a = untimed(p, "a");
        UUID b = untimed(p, "b");
        UUID timed = timed(p, "t", "09:00");
        UUID idea = add(p, "idea");
        UUID otherDay = add(p, "other", "\"date\":\"2027-05-03\"");
        Party elsewhere = party();
        UUID foreign = untimed(elsewhere, "foreign");
        var before = rows(p);

        for (String body : List.of(
                order(DAY, b), // one missing
                order(DAY), // empty for a group that is not
                order(DAY, b, a, UUID.randomUUID()),
                order(DAY, b, a, timed),
                order(DAY, b, a, idea),
                order(DAY, b, a, otherDay),
                order(DAY, b, foreign), // the right size, one from another trip
                order(null, b, a),
                order("2027-05-04", a))) {
            reorder(p.member(), p.trip(), body)
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("itinerary_changed"))
                    // Nothing about which id was wrong, or why.
                    .andExpect(jsonPath("$.detail").value("The activities of this group changed in the meantime."))
                    .andExpect(jsonPath("$.errors").doesNotExist());
        }

        assertThat(rows(p)).isEqualTo(before);
        assertThat(position(foreign)).isZero();
    }

    @Test
    void malformedRequestsAre400AndWriteNothing() throws Exception {
        Party p = party();
        UUID a = untimed(p, "a");
        var before = rows(p);

        for (String body : List.of("{\"activityIds\":[\"" + a + "\"]}", order(DAY, a, a), order(DAY, "nope"), "[]",
                order("2027-5-2", a), order(DAY, a) + " ".repeat(64 * 1024))) {
            reorder(p.member(), p.trip(), body).andExpect(status().isBadRequest());
        }
        reorder(p.member(), "nope", order(DAY, a)).andExpect(status().isBadRequest());

        assertThat(rows(p)).isEqualTo(before);
    }

    @Test
    void aNonMemberGetsTheMissingTrip404WhateverIsSent() throws Exception {
        Party p = party();
        UUID a = untimed(p, "a");
        UUID b = untimed(p, "b");
        UUID outsider = insertUser("Eve");
        var before = rows(p);

        JsonNode missing = withoutInstance(
                reorder(outsider, UUID.randomUUID(), order(DAY, b, a)).andExpect(status().isNotFound()));
        for (String body : List.of(order(DAY, b, a), order(DAY, a), "not json", "")) {
            assertThat(withoutInstance(reorder(outsider, p.trip(), body).andExpect(status().isNotFound())))
                    .isEqualTo(missing);
        }
        removeMember(p.owner(), p.trip(), p.member()).andExpect(status().isNoContent());
        reorder(p.member(), p.trip(), order(DAY, b, a)).andExpect(status().isNotFound());
        mockMvc.perform(put(url(p.trip()) + "/order").content(order(DAY, b, a)))
                .andExpect(status().isUnauthorized());

        assertThat(rows(p)).isEqualTo(before);
    }

    private static JsonNode withoutInstance(org.springframework.test.web.servlet.ResultActions result)
            throws Exception {
        var problem = (tools.jackson.databind.node.ObjectNode) body(result);
        problem.remove("instance");
        return problem;
    }

    @Test
    void aDayLeftOutsideTheTripDatesCanBeReorderedAndStaysWhereItIs() throws Exception {
        Party p = party();
        UUID a = untimed(p, "a");
        UUID b = untimed(p, "b");
        jdbc.update("UPDATE trips SET start_date = date '2027-06-01', end_date = date '2027-06-05' WHERE id = ?",
                p.trip());

        reorder(p.member(), p.trip(), order(DAY, b, a)).andExpect(status().isNoContent());

        assertThat(titles(p.owner(), p.trip())).containsExactly("b", "a");
        assertThat(jdbc.queryForList("SELECT DISTINCT activity_date::text FROM activities WHERE trip_id = ?",
                String.class, p.trip())).containsExactly(DAY);
    }

    @Test
    void aFailureHalfWayLeavesEveryPositionAsItWas() throws Exception {
        Party p = party();
        UUID a = untimed(p, "a");
        UUID b = untimed(p, "b");
        UUID c = untimed(p, "boom");
        var before = rows(p);
        // The third write of the reorder (c, b, a puts "a" last) fails inside the database.
        jdbc.execute("CREATE FUNCTION test_refuse_position() RETURNS trigger LANGUAGE plpgsql AS "
                + "$$ BEGIN RAISE EXCEPTION 'test failure'; END $$");
        jdbc.execute("CREATE TRIGGER test_refuse_position BEFORE UPDATE OF position ON activities FOR EACH ROW "
                + "WHEN (OLD.title = 'a') EXECUTE FUNCTION test_refuse_position()");
        try {
            reorder(p.owner(), p.trip(), order(DAY, c, b, a)).andExpect(status().isInternalServerError());
        } finally {
            jdbc.execute("DROP TRIGGER test_refuse_position ON activities");
            jdbc.execute("DROP FUNCTION test_refuse_position()");
        }

        assertThat(rows(p)).isEqualTo(before);
    }

    @Test
    void aFullTripOfIdeasCanBeReordered() throws Exception {
        Party p = party();
        seedActivities(p, 500);
        List<UUID> ids = new ArrayList<>(jdbc.queryForList(
                "SELECT id FROM activities WHERE trip_id = ? ORDER BY position, id", UUID.class, p.trip()));
        java.util.Collections.reverse(ids);

        reorder(p.member(), p.trip(), order(null, ids.toArray())).andExpect(status().isNoContent());

        assertThat(jdbc.queryForList("SELECT id FROM activities WHERE trip_id = ? ORDER BY position, id",
                UUID.class, p.trip())).isEqualTo(ids);
    }
}
