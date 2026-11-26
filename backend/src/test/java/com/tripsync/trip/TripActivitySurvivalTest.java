package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;

/**
 * Phase 5.2A against the migrated application database: leaving, removal and ownership transfer (the real
 * endpoints) leave activities exactly as they were; deleting the trip takes them. Rows are inserted with SQL, so
 * this stays about the database and the membership operations (the activity API has its own tests).
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripActivitySurvivalTest extends TripInviteeTestSupport {

    private void activity(UUID trip, UUID author, String title) {
        jdbc.update("INSERT INTO activities (trip_id, title, activity_date, start_time, position, created_by) "
                + "VALUES (?, ?, date '2027-05-01', time '10:00', 0, ?)", trip, title, author);
    }

    private List<Map<String, Object>> activities(UUID trip) {
        return jdbc.queryForList("SELECT * FROM activities WHERE trip_id = ? ORDER BY title", trip);
    }

    @Test
    void activitiesStayWhenTheirAuthorLeavesOrIsRemoved() throws Exception {
        UUID owner = insertUser("Ola");
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID leaver = newMemberOf(trip);
        UUID removed = newMemberOf(trip);
        activity(trip, leaver, "a");
        activity(trip, removed, "b");
        var before = activities(trip);
        assertThat(before).hasSize(2);

        leave(leaver, trip).andExpect(status().isNoContent());
        removeMember(owner, trip, removed).andExpect(status().isNoContent());

        assertThat(isMember(trip, leaver)).isFalse();
        assertThat(isMember(trip, removed)).isFalse();
        assertThat(activities(trip)).isEqualTo(before);
    }

    @Test
    void activitiesStayThroughAnOwnershipTransferAndTheFormerOwnersDeparture() throws Exception {
        UUID owner = insertUser("Ola");
        UUID trip = sqlTrip(owner, "2027-05-01");
        UUID heir = newMemberOf(trip);
        activity(trip, owner, "a");
        activity(trip, heir, "b");
        var before = activities(trip);

        mockMvc.perform(post("/api/v1/trips/" + trip + "/ownership").with(token(owner))
                .contentType(MediaType.APPLICATION_JSON).content("{\"userId\":\"" + heir + "\"}"))
                .andExpect(status().isNoContent());
        assertThat(activities(trip)).isEqualTo(before);
        leave(owner, trip).andExpect(status().isNoContent());

        assertThat(activities(trip)).isEqualTo(before);
        assertThat(activities(trip)).extracting(r -> r.get("created_by")).containsExactly(owner, heir);
    }

    @Test
    void deletingATripThroughTheApiDeletesItsActivitiesOnly() throws Exception {
        UUID owner = insertUser("Ola");
        UUID doomed = sqlTrip(owner, "2027-05-01");
        UUID kept = sqlTrip(owner, "2027-06-01");
        UUID member = newMemberOf(doomed);
        activity(doomed, owner, "a");
        activity(doomed, member, "b");
        activity(kept, owner, "c");

        deleteTrip(owner, doomed).andExpect(status().isNoContent());

        assertThat(activities(doomed)).isEmpty();
        assertThat(activities(kept)).hasSize(1);
    }
}
