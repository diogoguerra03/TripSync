package com.tripsync.planning;

import com.tripsync.planning.DayOrderSuggestion.Version;
import com.tripsync.trip.PathIds;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * {@code {date, activityIds, snapshot}}, all required: strictly typed, unknown and repeated fields refused, no id
 * twice in either list and every one of activityIds in the snapshot. Whether any of it still holds is decided under
 * the trip lock.
 */
record DayOrderApplyRequest(LocalDate date, List<UUID> activityIds, List<Version> snapshot) {

    /** Room for the 500 activities a trip can have, in compact JSON. */
    static final int MAX_BODY_BYTES = 64 * 1024;
    static final int MAX_ITEMS = 500;
    private static final Set<String> FIELDS = Set.of("date", "activityIds", "snapshot");
    private static final Set<String> ENTRY_FIELDS = Set.of("activityId", "version");

    static DayOrderApplyRequest parse(ObjectMapper json, byte[] body) {
        JsonNode root = DayOrderRequest.object(json, body, MAX_BODY_BYTES, FIELDS);
        LocalDate date = DayOrderRequest.date(root.get("date"));

        List<UUID> ids = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        for (JsonNode item : array(root.get("activityIds"), "activityIds")) {
            UUID id = id(item, "activityIds");
            if (!seen.add(id)) {
                throw DayOrderException.invalid("activityIds", "must not repeat an id");
            }
            ids.add(id);
        }

        List<Version> snapshot = new ArrayList<>();
        Set<UUID> known = new HashSet<>();
        for (JsonNode item : array(root.get("snapshot"), "snapshot")) {
            if (!item.isObject() || !Set.copyOf(item.propertyNames()).equals(ENTRY_FIELDS)) {
                throw DayOrderException.invalid("snapshot", "must contain only {activityId, version}");
            }
            UUID id = id(item.get("activityId"), "snapshot");
            JsonNode version = item.get("version");
            if (!version.isIntegralNumber() || !version.canConvertToInt() || version.intValue() < 0) {
                throw DayOrderException.invalid("snapshot", "has an invalid version");
            }
            if (!known.add(id)) {
                throw DayOrderException.invalid("snapshot", "must not repeat an id");
            }
            snapshot.add(new Version(id, version.intValue()));
        }
        if (!known.containsAll(seen)) {
            throw DayOrderException.invalid("activityIds", "must all be in the snapshot");
        }
        return new DayOrderApplyRequest(date, List.copyOf(ids), List.copyOf(snapshot));
    }

    private static JsonNode array(JsonNode value, String field) {
        if (value == null || value.isNull()) {
            throw DayOrderException.invalid(field, "is required");
        }
        if (!value.isArray()) {
            throw DayOrderException.invalid(field, "must be an array");
        }
        if (value.size() > MAX_ITEMS) {
            throw DayOrderException.invalid(field, "must have at most " + MAX_ITEMS + " items");
        }
        return value;
    }

    private static UUID id(JsonNode value, String field) {
        if (value == null || !value.isString() || !PathIds.isId(value.asString())) {
            throw DayOrderException.invalid(field, "must contain only activity ids");
        }
        return UUID.fromString(value.asString());
    }
}
