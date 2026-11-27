package com.tripsync.itinerary;

import com.tripsync.common.TextRules;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The body of POST and PATCH of an activity: which properties were sent, with their values in their stored form.
 * It is parsed by the service AFTER the caller's membership was established (so a non-member learns nothing about
 * validation), from bytes, never bound by Spring MVC (whose DEBUG log would print it).
 *
 * <p>Absent and explicit null differ in a PATCH (keep, or clear). Any JSON object is accepted; unknown properties
 * (id, tripId, createdBy, position, timestamps...) are ignored, so no client sets them; a repeated property or
 * anything after the object is a malformed body. Types are strict: text, dates, times and enum names are JSON
 * strings, version is a JSON integer, coordinates are JSON numbers. Errors name the field and never repeat the
 * input.
 *
 * <p>"place" is one value: absent, null, or a whole {@link Place} (latitude, longitude and source required, placeId
 * and attribution optional). It is never merged with the stored one. Its values are refused when wrong, not
 * trimmed or corrected; only the accepted coordinates are rounded.
 */
final class ActivityRequest {

    static final String TITLE = "title";
    static final String DESCRIPTION = "description";
    static final String CATEGORY = "category";
    static final String DATE = "date";
    static final String START_TIME = "startTime";
    static final String END_TIME = "endTime";
    static final String LOCATION_NAME = "locationName";
    static final String ADDRESS = "address";
    static final String PLACE = "place";
    static final String STATUS = "status";
    static final String VERSION = "version";

    /** Room for every text field at its maximum written entirely as JSON unicode escapes. */
    static final int MAX_BODY_BYTES = 64 * 1024;

    private static final Pattern DATE_TEXT = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern TIME_TEXT = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d");

    private final Set<String> present = new HashSet<>();
    private final List<Map<String, String>> errors = new ArrayList<>();
    private final JsonNode root;

    private String title;
    private String description;
    private ActivityCategory category;
    private LocalDate date;
    private LocalTime startTime;
    private LocalTime endTime;
    private String locationName;
    private String address;
    private Place place;
    private ActivityStatus status;
    private int version;

    private ActivityRequest(JsonNode root) {
        this.root = root;
        title = read(TITLE, TextRules::normalizeLine);
        description = read(DESCRIPTION, TextRules::normalizeMultiline);
        category = read(CATEGORY, text -> name(CATEGORY, ActivityCategory.class, text));
        date = read(DATE, this::date);
        startTime = read(START_TIME, text -> time(START_TIME, text));
        endTime = read(END_TIME, text -> time(END_TIME, text));
        locationName = read(LOCATION_NAME, TextRules::normalizeOptionalLine);
        address = read(ADDRESS, TextRules::normalizeOptionalLine);
        place = readPlace();
        status = read(STATUS, text -> name(STATUS, ActivityStatus.class, text));
    }

    /** A creation: a null or absent category or status takes its default, and "version" is ignored. */
    static ActivityRequest forCreate(ObjectMapper json, byte[] body) {
        ActivityRequest request = new ActivityRequest(object(json, body));
        request.failIfInvalid();
        return request;
    }

    /**
     * A PATCH: "version" is required, category and status cannot be null (a null title is refused with the
     * resulting activity), and at least one other property must be there.
     */
    static ActivityRequest forPatch(ObjectMapper json, byte[] body) {
        ActivityRequest request = new ActivityRequest(object(json, body));
        request.readVersion();
        for (String field : List.of(CATEGORY, STATUS)) {
            JsonNode value = request.root.get(field);
            if (value != null && value.isNull()) {
                request.error(field, "must not be null");
            }
        }
        request.failIfInvalid();
        if (request.present.isEmpty()) {
            throw ActivityValidationException.noFields();
        }
        return request;
    }

    /** The body as one JSON object, or "Malformed request body." */
    static JsonNode object(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw ActivityValidationException.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw ActivityValidationException.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw ActivityValidationException.malformedBody();
        }
        return root;
    }

    private <T> T read(String field, Function<String, T> convert) {
        JsonNode value = root.get(field);
        if (value == null) {
            return null;
        }
        present.add(field);
        if (value.isNull()) {
            return null;
        }
        if (!value.isString()) {
            error(field, "must be a string");
            return null;
        }
        return convert.apply(value.asString());
    }

    private Place readPlace() {
        JsonNode value = root.get(PLACE);
        if (value == null) {
            return null;
        }
        present.add(PLACE);
        if (value.isNull()) {
            return null;
        }
        if (!value.isObject()) {
            error(PLACE, "must be an object");
            return null;
        }
        Double latitude = coordinate(value, "latitude", Place.MAX_LATITUDE);
        Double longitude = coordinate(value, "longitude", Place.MAX_LONGITUDE);
        PlaceSource source = placeSource(value);
        String placeId = placeText(value, "placeId", Place.MAX_PLACE_ID);
        String attribution = placeText(value, "attribution", Place.MAX_ATTRIBUTION);
        if (latitude == null || longitude == null || source == null) {
            return null; // the reason is among the errors
        }
        return new Place(latitude, longitude, source, placeId, attribution);
    }

    /** A required JSON number from -limit to limit, checked before any rounding; null (with an error) otherwise. */
    private Double coordinate(JsonNode of, String name, double limit) {
        String field = PLACE + "." + name;
        JsonNode value = of.get(name);
        if (value == null || value.isNull()) {
            error(field, "is required");
            return null;
        }
        if (!value.isNumber()) {
            error(field, "must be a number");
            return null;
        }
        double number;
        try {
            number = value.doubleValue();
        } catch (JacksonException e) {
            number = Double.NaN; // an integer too large for a double
        }
        // Also false for NaN and for the infinity that a huge decimal becomes.
        if (!(number >= -limit && number <= limit)) {
            error(field, "must be between -" + (int) limit + " and " + (int) limit);
            return null;
        }
        return number;
    }

    private PlaceSource placeSource(JsonNode of) {
        String field = PLACE + ".source";
        JsonNode value = of.get("source");
        if (value == null || value.isNull()) {
            error(field, "is required");
            return null;
        }
        if (!value.isString()) {
            error(field, "must be a string");
            return null;
        }
        return name(field, PlaceSource.class, value.asString());
    }

    /** An optional line of text kept exactly as sent: what the rules refuse is an error, never cleaned. */
    private String placeText(JsonNode of, String name, int max) {
        String field = PLACE + "." + name;
        JsonNode value = of.get(name);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isString()) {
            error(field, "must be a string");
            return null;
        }
        String text = value.asString();
        String problem = text.isEmpty() ? "must not be empty" : TextRules.lineProblem(text, max);
        if (problem != null) {
            error(field, problem);
            return null;
        }
        return text;
    }

    private <E extends Enum<E>> E name(String field, Class<E> type, String text) {
        for (E constant : type.getEnumConstants()) {
            if (constant.name().equals(text)) {
                return constant;
            }
        }
        error(field, "has an invalid value");
        return null;
    }

    private LocalDate date(String text) {
        LocalDate parsed = strictDate(text);
        if (parsed == null) {
            error(DATE, "must be a valid date (yyyy-MM-dd)");
        }
        return parsed;
    }

    /** A real calendar date written yyyy-MM-dd, or null. */
    static LocalDate strictDate(String text) {
        if (DATE_TEXT.matcher(text).matches()) {
            try {
                return LocalDate.parse(text); // strict: no 30 February
            } catch (DateTimeException e) {
                // not a date
            }
        }
        return null;
    }

    private LocalTime time(String field, String text) {
        if (!TIME_TEXT.matcher(text).matches()) {
            error(field, "must be a time HH:mm from 00:00 to 23:59");
            return null;
        }
        return LocalTime.parse(text);
    }

    private void readVersion() {
        JsonNode value = root.get(VERSION);
        if (value == null || value.isNull()) {
            error(VERSION, "is required");
        } else if (!value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < 0) {
            error(VERSION, "must be a non-negative integer");
        } else {
            version = value.intValue();
        }
    }

    private void error(String field, String message) {
        errors.add(Map.of("field", field, "message", message));
    }

    private void failIfInvalid() {
        if (!errors.isEmpty()) {
            throw new ActivityValidationException(errors);
        }
    }

    /** The activity a creation asks for. */
    ActivityDraft toNewDraft() {
        return new ActivityDraft(title, description, category == null ? ActivityCategory.OTHER : category, date,
                startTime, endTime, locationName, address, place,
                status == null ? ActivityStatus.PLANNED : status);
    }

    /**
     * {@code current} with the properties that were sent replaced (null clears). The location also depends on the
     * text: see {@link #placeAfter}.
     */
    ActivityDraft applyTo(ActivityDraft current) {
        String newLocationName = pick(LOCATION_NAME, locationName, current.locationName());
        String newAddress = pick(ADDRESS, address, current.address());
        return new ActivityDraft(
                pick(TITLE, title, current.title()),
                pick(DESCRIPTION, description, current.description()),
                pick(CATEGORY, category, current.category()),
                pick(DATE, date, current.date()),
                pick(START_TIME, startTime, current.startTime()),
                pick(END_TIME, endTime, current.endTime()),
                newLocationName,
                newAddress,
                placeAfter(current, newLocationName, newAddress),
                pick(STATUS, status, current.status()));
    }

    /**
     * A place that was sent (null included) wins. Otherwise the stored one is dropped when this change makes it
     * doubtful: the normalised address is different, or the name was removed and no address is left. Renaming alone
     * keeps it, and so does a change of anything else, even of an activity that has a place and no text at all.
     */
    private Place placeAfter(ActivityDraft current, String newLocationName, String newAddress) {
        if (present.contains(PLACE)) {
            return place;
        }
        boolean addressChanged = !Objects.equals(newAddress, current.address());
        boolean lastTextRemoved = current.locationName() != null && newLocationName == null && newAddress == null;
        return addressChanged || lastTextRemoved ? null : current.place();
    }

    private <T> T pick(String field, T sent, T current) {
        return present.contains(field) ? sent : current;
    }

    /** The version the client last saw (PATCH only). */
    int version() {
        return version;
    }

    /** No user text reaches a log. */
    @Override
    public String toString() {
        return "ActivityRequest[redacted]";
    }
}
