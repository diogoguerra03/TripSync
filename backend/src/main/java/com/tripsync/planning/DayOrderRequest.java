package com.tripsync.planning;

import com.tripsync.trip.PathIds;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** {@code {date, startActivityId?}}: strictly typed, unknown and repeated fields refused. */
record DayOrderRequest(LocalDate date, UUID startActivityId) {

    static final int MAX_BODY_BYTES = 1024;
    private static final Set<String> FIELDS = Set.of("date", "startActivityId");
    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");

    static DayOrderRequest parse(ObjectMapper json, byte[] body) {
        JsonNode root = object(json, body, MAX_BODY_BYTES, FIELDS);
        return new DayOrderRequest(date(root.get("date")), start(root.get("startActivityId")));
    }

    /** The body as one JSON object of at most {@code max} bytes with no other fields than {@code fields}. */
    static JsonNode object(ObjectMapper json, byte[] body, int max, Set<String> fields) {
        if (body == null || body.length == 0 || body.length > max) {
            throw DayOrderException.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw DayOrderException.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw DayOrderException.malformedBody();
        }
        for (String name : root.propertyNames()) {
            if (!fields.contains(name)) {
                throw DayOrderException.invalid("body", "has an unknown field");
            }
        }
        return root;
    }

    static LocalDate date(JsonNode value) {
        if (value == null || value.isNull()) {
            throw DayOrderException.invalid("date", "is required");
        }
        if (value.isString() && DATE.matcher(value.asString()).matches()) {
            try {
                return LocalDate.parse(value.asString());
            } catch (DateTimeParseException e) {
                // reported below
            }
        }
        throw DayOrderException.invalid("date", "must be a valid date (yyyy-MM-dd)");
    }

    private static UUID start(JsonNode value) {
        if (value == null || value.isNull()) {
            return null;
        }
        if (value.isString() && PathIds.isId(value.asString())) {
            return UUID.fromString(value.asString());
        }
        throw DayOrderException.invalid("startActivityId", "must be an activity id");
    }
}
