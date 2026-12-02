package com.tripsync.booking;

import com.tripsync.common.TextRules;
import com.tripsync.trip.PathIds;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The bodies of the booking routes, parsed from bytes by the service after authorization. Strict types; a repeated
 * property or anything after the object is a malformed body (400); other properties are ignored. Field problems are
 * collected and answered together (422) and name the field and a code, never the value.
 *
 * <p>Text: every optional text field is normalised (see {@link TextRules}); a blank value is "none". Title (1..100),
 * provider (100), origin, destination, location name (100), address (300) and confirmation reference (64) are lines;
 * notes (2000) are multiline text, where newline and tab are the only control characters allowed. The link follows
 * {@link BookingUrls}. Dates are {@code yyyy-MM-dd}, times {@code HH:mm}; ids are canonical UUIDs.
 *
 * <p>A PATCH carries the booking's {@code version} and only the fields to change: an absent field is unchanged, an
 * explicit null clears a nullable one, and null for title, category or status is refused.
 */
final class BookingRequests {

    static final int MAX_BODY_BYTES = 32 * 1024;
    static final int MAX_TITLE = 100;
    static final int MAX_NOTES = 2000;

    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern TIME = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d");

    /** A new booking, already checked in full except for its links. */
    record Create(BookingDraft draft) {
    }

    /** The version the caller saw and the fields it sends, each already checked on its own; null clears. */
    record Patch(int version, Map<String, Object> changes) {
        BookingDraft applyTo(BookingDraft before) {
            BookingDraft after = before.copy();
            changes.forEach(after::set);
            return after;
        }
    }

    private final JsonNode root;
    private final List<Issue> issues = new ArrayList<>();
    private final Map<String, Object> changes = new LinkedHashMap<>();

    private BookingRequests(JsonNode root) {
        this.root = root;
    }

    static Create create(ObjectMapper json, byte[] body) {
        BookingRequests request = new BookingRequests(object(json, body));
        request.fields();
        for (String required : List.of("title", "category")) {
            if (!request.root.has(required)) {
                request.issue(required, "required", "is required");
            }
        }
        request.failIfInvalid();
        BookingDraft draft = new BookingDraft();
        request.changes.forEach(draft::set);
        List<Issue> rules = BookingRules.check(draft);
        if (!rules.isEmpty()) {
            throw BookingProblems.invalid(rules);
        }
        return new Create(draft);
    }

    static Patch patch(ObjectMapper json, byte[] body) {
        BookingRequests request = new BookingRequests(object(json, body));
        int version = request.version();
        request.fields();
        request.failIfInvalid();
        return new Patch(version, request.changes);
    }

    /** The optional exact value of a list filter, or null for "any"; anything unknown is a 422 on that field. */
    static BookingCategory categoryFilter(String text) {
        BookingCategory category = text == null || text.isEmpty() ? null : BookingCategory.parse(text);
        if (text != null && !text.isEmpty() && category == null) {
            throw BookingProblems.invalid(List.of(new Issue("category", "invalid_value", "is not a known value")));
        }
        return category;
    }

    static BookingStatus statusFilter(String text) {
        BookingStatus status = text == null || text.isEmpty() ? null : BookingStatus.parse(text);
        if (text != null && !text.isEmpty() && status == null) {
            throw BookingProblems.invalid(List.of(new Issue("status", "invalid_value", "is not a known value")));
        }
        return status;
    }

    private void fields() {
        text("title", MAX_TITLE, false, true);
        text("provider", 100, false, false);
        text("confirmationRef", 64, false, false);
        text("origin", 100, false, false);
        text("destination", 100, false, false);
        text("locationName", 100, false, false);
        text("address", 300, false, false);
        text("notes", MAX_NOTES, true, false);
        url();
        category();
        status();
        date("startDate");
        time("startTime");
        zone("startTimeZone");
        date("endDate");
        time("endTime");
        zone("endTimeZone");
        id("activityId");
        id("expenseId");
    }

    private void text(String field, int max, boolean multiline, boolean required) {
        if (!root.has(field)) {
            return;
        }
        JsonNode value = root.get(field);
        if (value.isNull()) {
            if (required) {
                issue(field, "must_not_be_null", "must not be null");
            } else {
                changes.put(field, null);
            }
            return;
        }
        if (!value.isString()) {
            issue(field, "not_a_string", "must be a string");
            return;
        }
        String text;
        String problem;
        if (multiline) {
            text = TextRules.normalizeMultiline(value.asString());
            problem = TextRules.multilineProblem(text, max);
        } else {
            text = required ? TextRules.normalizeLine(value.asString())
                    : TextRules.normalizeOptionalLine(value.asString());
            if (required && text.isEmpty()) {
                issue(field, "required", "must not be empty");
                return;
            }
            problem = TextRules.lineProblem(text, max);
        }
        if (problem != null) {
            issue(field, problem.startsWith("must be at most") ? "too_long" : "invalid_text", problem);
            return;
        }
        changes.put(field, text);
    }

    private void url() {
        JsonNode value = root.get("url");
        if (value == null) {
            return;
        }
        if (value.isNull()) {
            changes.put("url", null);
        } else if (!value.isString()) {
            issue("url", "not_a_string", "must be a string");
        } else {
            String raw = value.asString().strip();
            if (raw.isEmpty()) {
                changes.put("url", null);
                return;
            }
            String normalized = BookingUrls.normalize(raw);
            if (normalized == null) {
                issue("url", "invalid_url", "must be an https link of at most " + BookingUrls.MAX_LENGTH
                        + " characters");
            } else {
                changes.put("url", normalized);
            }
        }
    }

    private void category() {
        JsonNode value = root.get("category");
        if (value == null) {
            return;
        }
        if (value.isNull()) {
            issue("category", "must_not_be_null", "must not be null");
        } else if (!value.isString() || BookingCategory.parse(value.asString()) == null) {
            issue("category", "invalid_value", "is not a known value");
        } else {
            changes.put("category", BookingCategory.parse(value.asString()));
        }
    }

    private void status() {
        JsonNode value = root.get("status");
        if (value == null) {
            return;
        }
        if (value.isNull()) {
            issue("status", "must_not_be_null", "must not be null");
        } else if (!value.isString() || BookingStatus.parse(value.asString()) == null) {
            issue("status", "invalid_value", "is not a known value");
        } else {
            changes.put("status", BookingStatus.parse(value.asString()));
        }
    }

    private void date(String field) {
        JsonNode value = root.get(field);
        if (value == null) {
            return;
        }
        if (value.isNull()) {
            changes.put(field, null);
            return;
        }
        if (value.isString() && DATE.matcher(value.asString()).matches()) {
            try {
                changes.put(field, LocalDate.parse(value.asString()));
                return;
            } catch (DateTimeParseException e) {
                // falls through to the generic refusal
            }
        }
        issue(field, "invalid_date", "must be a valid date (yyyy-MM-dd)");
    }

    private void time(String field) {
        JsonNode value = root.get(field);
        if (value == null) {
            return;
        }
        if (value.isNull()) {
            changes.put(field, null);
        } else if (value.isString() && TIME.matcher(value.asString()).matches()) {
            changes.put(field, LocalTime.parse(value.asString()));
        } else {
            issue(field, "invalid_time", "must be a time of day (HH:mm)");
        }
    }

    private void zone(String field) {
        JsonNode value = root.get(field);
        if (value == null) {
            return;
        }
        if (value.isNull()) {
            changes.put(field, null);
        } else if (value.isString() && BookingRules.acceptedZone(value.asString())) {
            changes.put(field, value.asString());
        } else {
            issue(field, "invalid_time_zone", "must be an IANA zone such as Europe/Lisbon");
        }
    }

    private void id(String field) {
        JsonNode value = root.get(field);
        if (value == null) {
            return;
        }
        if (value.isNull()) {
            changes.put(field, null);
        } else if (value.isString() && PathIds.isId(value.asString())) {
            changes.put(field, UUID.fromString(value.asString()));
        } else {
            issue(field, "invalid_id", "must be an id");
        }
    }

    private int version() {
        JsonNode value = root.get("version");
        if (value == null || !value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < 0) {
            issue("version", "invalid_version", "must be a non-negative integer");
            return -1;
        }
        return value.intValue();
    }

    private void issue(String field, String code, String message) {
        issues.add(new Issue(field, code, message));
    }

    private void failIfInvalid() {
        if (!issues.isEmpty()) {
            throw BookingProblems.invalid(issues);
        }
    }

    private static JsonNode object(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw BookingProblems.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw BookingProblems.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw BookingProblems.malformedBody();
        }
        return root;
    }
}
