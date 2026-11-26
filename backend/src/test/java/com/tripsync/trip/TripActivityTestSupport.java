package com.tripsync.trip;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

/** Helpers of the activity API tests; they share {@link TripDbTestSupport} (and its cleanup, activities first). */
abstract class TripActivityTestSupport extends TripDbTestSupport {

    /** A trip from 2027-05-01 to 2027-05-07 with its owner and one plain member. */
    record Party(UUID owner, UUID member, UUID trip) {
    }

    Party party() {
        UUID owner = insertUser("Ola");
        UUID trip = sqlTrip(owner, "2027-05-01");
        jdbc.update("UPDATE trips SET end_date = date '2027-05-07' WHERE id = ?", trip);
        UUID member = insertUser("Bea");
        addMember(trip, member);
        return new Party(owner, member, trip);
    }

    static String url(Object trip) {
        return "/api/v1/trips/" + trip + "/activities";
    }

    ResultActions listActivities(UUID user, Object trip) throws Exception {
        return mockMvc.perform(get(url(trip)).with(token(user)));
    }

    ResultActions createActivity(UUID user, Object trip, String json) throws Exception {
        return mockMvc.perform(post(url(trip)).with(token(user)).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    ResultActions patchActivity(UUID user, Object trip, Object activity, String json) throws Exception {
        return mockMvc.perform(patch(url(trip) + "/" + activity).with(token(user))
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    ResultActions deleteActivity(UUID user, Object trip, Object activity) throws Exception {
        return mockMvc.perform(delete(url(trip) + "/" + activity).with(token(user)));
    }

    ResultActions reorder(UUID user, Object trip, String json) throws Exception {
        return mockMvc.perform(put(url(trip) + "/order").with(token(user))
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    /** {@code {"date": date, "activityIds": [...]}}; a null date is the unscheduled backlog. */
    static String order(String date, Object... ids) {
        StringBuilder json = new StringBuilder("{\"date\":")
                .append(date == null ? "null" : "\"" + date + "\"").append(",\"activityIds\":[");
        for (int i = 0; i < ids.length; i++) {
            json.append(i == 0 ? "\"" : ",\"").append(ids[i]).append('"');
        }
        return json.append("]}").toString();
    }

    static String bodyText(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    static JsonNode body(ResultActions result) throws Exception {
        return JSON.readTree(bodyText(result));
    }

    /** Creates through the API and returns the response body. */
    JsonNode created(UUID user, UUID trip, String json) throws Exception {
        return body(createActivity(user, trip, json).andExpect(status().isCreated()));
    }

    static UUID id(JsonNode activity) {
        return UUID.fromString(activity.get("id").asString());
    }

    /** {@code {"title": title}} plus the given JSON members. */
    static String titled(String title, String... members) {
        StringBuilder json = new StringBuilder("{\"title\":").append(JSON.writeValueAsString(title));
        for (String member : members) {
            json.append(',').append(member);
        }
        return json.append('}').toString();
    }

    List<String> titles(UUID user, UUID trip) throws Exception {
        List<String> titles = new ArrayList<>();
        for (JsonNode item : body(listActivities(user, trip).andExpect(status().isOk())).get("items")) {
            titles.add(item.get("title").asString());
        }
        return titles;
    }

    Map<String, Object> activityRow(UUID id) {
        return jdbc.queryForMap("SELECT * FROM activities WHERE id = ?", id);
    }

    int activityCount(UUID trip) {
        return jdbc.queryForObject("SELECT count(*) FROM activities WHERE trip_id = ?", Integer.class, trip);
    }

    /** {@code count} activities inserted directly, unscheduled, positions 0.. */
    void seedActivities(Party p, int count) {
        jdbc.update("INSERT INTO activities (trip_id, title, position, created_by, status) "
                + "SELECT ?, 'seed', n - 1, ?, CASE n % 3 WHEN 0 THEN 'PLANNED' WHEN 1 THEN 'COMPLETED' "
                + "ELSE 'CANCELLED' END FROM generate_series(1, ?) AS n", p.trip(), p.owner(), count);
    }
}
