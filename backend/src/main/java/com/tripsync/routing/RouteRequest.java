package com.tripsync.routing;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * {@code {date, mode?, overrides?: [{fromActivityId, toActivityId, mode}]}}. Unknown fields are refused, so nothing
 * such as coordinates can be sent in the belief that it is used. An override names a pair of activities; one that is
 * not a leg of the day is ignored.
 */
record RouteRequest(LocalDate date, RoutingMode mode, Map<Pair, RoutingMode> overrides) {

    static final int MAX_BODY_BYTES = 8 * 1024;
    static final int MAX_OVERRIDES = 30;

    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern ID =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    record Pair(UUID from, UUID to) {
    }

    RoutingMode modeOf(UUID from, UUID to) {
        return overrides.getOrDefault(new Pair(from, to), mode);
    }

    static RouteRequest parse(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw RoutingException.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw RoutingException.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw RoutingException.malformedBody();
        }
        only(root, Set.of("date", "mode", "overrides"), "body");
        JsonNode mode = root.get("mode");
        return new RouteRequest(date(root.get("date")),
                mode == null || mode.isNull() ? RoutingMode.WALK : mode(mode, "mode"),
                overrides(root.get("overrides")));
    }

    private static void only(JsonNode object, Set<String> known, String where) {
        for (String name : object.propertyNames()) {
            if (!known.contains(name)) {
                // The name is the client's text: it is not repeated.
                throw RoutingException.invalid(where, "has an unknown field");
            }
        }
    }

    private static LocalDate date(JsonNode value) {
        if (value == null || value.isNull()) {
            throw RoutingException.invalid("date", "is required");
        }
        if (value.isString() && DATE.matcher(value.asString()).matches()) {
            try {
                return LocalDate.parse(value.asString());
            } catch (DateTimeException e) {
                // reported below
            }
        }
        throw RoutingException.invalid("date", "must be a valid date (yyyy-MM-dd)");
    }

    private static RoutingMode mode(JsonNode value, String field) {
        if (value != null && value.isString()) {
            for (RoutingMode mode : RoutingMode.values()) {
                if (mode.name().equals(value.asString())) {
                    return mode;
                }
            }
        }
        throw RoutingException.invalid(field, "must be WALK or DRIVE");
    }

    private static Map<Pair, RoutingMode> overrides(JsonNode value) {
        if (value == null || value.isNull()) {
            return Map.of();
        }
        if (!value.isArray() || value.size() > MAX_OVERRIDES) {
            throw RoutingException.invalid("overrides", "must be a list of at most " + MAX_OVERRIDES);
        }
        Map<Pair, RoutingMode> overrides = new HashMap<>();
        for (int i = 0; i < value.size(); i++) {
            String field = "overrides[" + i + "]";
            JsonNode item = value.get(i);
            if (!item.isObject()) {
                throw RoutingException.invalid(field, "must be an object");
            }
            only(item, Set.of("fromActivityId", "toActivityId", "mode"), field);
            Pair pair = new Pair(id(item.get("fromActivityId"), field + ".fromActivityId"),
                    id(item.get("toActivityId"), field + ".toActivityId"));
            if (overrides.put(pair, mode(item.get("mode"), field + ".mode")) != null) {
                throw RoutingException.invalid(field, "repeats a leg");
            }
        }
        return Map.copyOf(overrides);
    }

    private static UUID id(JsonNode value, String field) {
        if (value != null && value.isString() && ID.matcher(value.asString()).matches()) {
            return UUID.fromString(value.asString());
        }
        throw RoutingException.invalid(field, "must be an activity id");
    }
}
