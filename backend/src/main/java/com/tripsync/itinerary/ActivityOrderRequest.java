package com.tripsync.itinerary;

import com.tripsync.trip.PathIds;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The body of {@code PUT /activities/order}: a day (or null, the unscheduled backlog) and that group's activities in
 * the wanted order. Parsed like {@link ActivityRequest}: after membership, from bytes, strictly typed, unknown
 * properties ignored, errors naming the field and never repeating the input. Whether the ids are the group's is the
 * service's business.
 *
 * <p>"date" must be present, so that a client cannot reorder the backlog by forgetting it.
 *
 * <p>"expectedActivityIds" is optional: the order the caller was looking at. When present it must be the group's order
 * under the lock, or nothing is written (409 {@code itinerary_changed}), so that two members who reorder the same day
 * from the same view do not silently overwrite each other. Without it the last reorder wins, as before.
 */
record ActivityOrderRequest(LocalDate date, List<UUID> activityIds, List<UUID> expectedActivityIds) {

    static final String ACTIVITY_IDS = "activityIds";
    static final String EXPECTED_IDS = "expectedActivityIds";

    static ActivityOrderRequest parse(ObjectMapper json, byte[] body) {
        JsonNode root = ActivityRequest.object(json, body);
        List<Map<String, String>> errors = new ArrayList<>();
        LocalDate date = date(root.get(ActivityRequest.DATE), errors);
        List<UUID> ids = ids(root.get(ACTIVITY_IDS), ACTIVITY_IDS, true, errors);
        JsonNode expectedNode = root.get(EXPECTED_IDS);
        List<UUID> expected = expectedNode == null || expectedNode.isNull() ? null
                : ids(expectedNode, EXPECTED_IDS, false, errors);
        if (!errors.isEmpty()) {
            throw new ActivityValidationException(errors);
        }
        return new ActivityOrderRequest(date, ids, expected);
    }

    private static LocalDate date(JsonNode value, List<Map<String, String>> errors) {
        if (value == null) {
            error(errors, ActivityRequest.DATE, "is required");
        } else if (!value.isNull()) {
            if (!value.isString()) {
                error(errors, ActivityRequest.DATE, "must be a string");
                return null;
            }
            LocalDate date = ActivityRequest.strictDate(value.asString());
            if (date == null) {
                error(errors, ActivityRequest.DATE, "must be a valid date (yyyy-MM-dd)");
            }
            return date;
        }
        return null;
    }

    private static List<UUID> ids(JsonNode value, String field, boolean required, List<Map<String, String>> errors) {
        List<UUID> ids = new ArrayList<>();
        if (value == null || value.isNull()) {
            if (required) {
                error(errors, field, "is required");
            }
        } else if (!value.isArray()) {
            error(errors, field, "must be an array");
        } else if (value.size() > ActivityService.MAX_ACTIVITIES) {
            error(errors, field, "must have at most " + ActivityService.MAX_ACTIVITIES + " items");
        } else {
            Set<UUID> seen = new HashSet<>();
            for (JsonNode item : value) {
                if (!item.isString() || !PathIds.isId(item.asString())) {
                    error(errors, field, "must contain only activity ids");
                    break;
                }
                UUID id = UUID.fromString(item.asString()); // one id, whatever its letter case
                if (!seen.add(id)) {
                    error(errors, field, "must not repeat an id");
                    break;
                }
                ids.add(id);
            }
        }
        return List.copyOf(ids);
    }

    private static void error(List<Map<String, String>> errors, String field, String message) {
        errors.add(Map.of("field", field, "message", message));
    }
}
