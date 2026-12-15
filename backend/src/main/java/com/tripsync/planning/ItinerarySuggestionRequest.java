package com.tripsync.planning;

import com.tripsync.places.CandidateProperties;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * {@code {dates: [1..3], pace, interests: [1..5], language?}}: strictly typed, unknown and repeated fields refused.
 * Nothing about places can be sent: no candidate, no identifier, no coordinate.
 *
 * @param dates in calendar order, each once
 * @param language a two-letter code for the names of places that have several, or null
 */
record ItinerarySuggestionRequest(List<LocalDate> dates, Pace pace, Set<Interest> interests, String language) {

    static final int MAX_BODY_BYTES = 1024;
    private static final Set<String> FIELDS = Set.of("dates", "pace", "interests", "language");
    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern LANGUAGE = Pattern.compile("[a-z]{2}");

    static ItinerarySuggestionRequest parse(ObjectMapper json, byte[] body) {
        JsonNode root = DayOrderRequest.object(json, body, MAX_BODY_BYTES, FIELDS);
        return new ItinerarySuggestionRequest(dates(root.get("dates")), pace(root.get("pace")),
                interests(root.get("interests")), language(root.get("language")));
    }

    private static List<LocalDate> dates(JsonNode value) {
        if (value == null || !value.isArray() || value.isEmpty() || value.size() > SuggestionRules.MAX_DAYS) {
            throw invalid("dates", "must list 1 to " + SuggestionRules.MAX_DAYS + " dates");
        }
        TreeSet<LocalDate> dates = new TreeSet<>();
        for (JsonNode item : value) {
            if (!dates.add(date(item))) {
                throw invalid("dates", "must not repeat a date");
            }
        }
        return List.copyOf(dates);
    }

    private static LocalDate date(JsonNode value) {
        if (value.isString() && DATE.matcher(value.asString()).matches()) {
            try {
                return LocalDate.parse(value.asString());
            } catch (DateTimeParseException e) {
                // reported below
            }
        }
        throw invalid("dates", "must be valid dates (yyyy-MM-dd)");
    }

    private static Pace pace(JsonNode value) {
        return Arrays.stream(Pace.values())
                .filter(p -> value != null && value.isString() && p.wireName().equals(value.asString())).findFirst()
                .orElseThrow(() -> invalid("pace", "must be relaxed, balanced or intensive"));
    }

    private static Set<Interest> interests(JsonNode value) {
        if (value == null || !value.isArray() || value.isEmpty() || value.size() > CandidateProperties.MAX_INTERESTS) {
            throw invalid("interests", "must list 1 to " + CandidateProperties.MAX_INTERESTS + " interests");
        }
        Set<Interest> interests = EnumSet.noneOf(Interest.class);
        for (JsonNode item : value) {
            Interest interest = Arrays.stream(Interest.values())
                    .filter(i -> item.isString() && i.wireName().equals(item.asString())).findFirst()
                    .orElseThrow(() -> invalid("interests", "has an unknown interest"));
            if (!interests.add(interest)) {
                throw invalid("interests", "must not repeat an interest");
            }
        }
        return interests;
    }

    private static String language(JsonNode value) {
        if (value == null || value.isNull()) {
            return null;
        }
        if (value.isString() && LANGUAGE.matcher(value.asString()).matches()) {
            return value.asString();
        }
        throw invalid("language", "must be a two-letter ISO 639-1 code in lower case");
    }

    private static DayOrderException invalid(String field, String message) {
        return DayOrderException.invalid(field, message);
    }
}
