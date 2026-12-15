package com.tripsync.planning;

import com.tripsync.trip.PathIds;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * {@code {proposalToken, suggestionIds: [1..12], idempotencyKey}}: strictly typed, unknown and repeated fields refused.
 * Nothing about a place, a date or a category can be sent.
 *
 * @param suggestionIds each once, in text order, so that the same selection is the same request
 */
record SuggestionApplicationRequest(String proposalToken, List<String> suggestionIds, UUID idempotencyKey) {

    static final int MAX_BODY_BYTES = 96 * 1024;
    private static final int MAX_SELECTION = SuggestionRules.MAX_DAYS * Pace.INTENSIVE.perDay();
    private static final Set<String> FIELDS = Set.of("proposalToken", "suggestionIds", "idempotencyKey");

    private static final Pattern ID = Pattern.compile("s[1-9][0-9]?");

    static SuggestionApplicationRequest parse(ObjectMapper json, byte[] body) {
        JsonNode root = DayOrderRequest.object(json, body, MAX_BODY_BYTES, FIELDS);
        return new SuggestionApplicationRequest(token(root.get("proposalToken")), ids(root.get("suggestionIds")),
                key(root.get("idempotencyKey")));
    }

    private static String token(JsonNode value) {
        if (value != null && value.isString() && !value.asString().isEmpty()) {
            return value.asString();
        }
        throw DayOrderException.invalid("proposalToken", "is required");
    }

    private static List<String> ids(JsonNode value) {
        if (value == null || !value.isArray() || value.isEmpty() || value.size() > MAX_SELECTION) {
            throw DayOrderException.invalid("suggestionIds", "must list 1 to " + MAX_SELECTION + " suggestions");
        }
        Set<String> ids = new LinkedHashSet<>();
        for (JsonNode item : value) {
            // The form of the issued ids: nothing else, so that a joined list cannot pass for the same request.
            if (!item.isString() || !ID.matcher(item.asString()).matches()) {
                throw DayOrderException.invalid("suggestionIds", "must list suggestion identifiers");
            }
            if (!ids.add(item.asString())) {
                throw DayOrderException.invalid("suggestionIds", "must not repeat a suggestion");
            }
        }
        List<String> sorted = new ArrayList<>(ids);
        sorted.sort(null);
        return List.copyOf(sorted);
    }

    private static UUID key(JsonNode value) {
        if (value != null && value.isString() && PathIds.isId(value.asString())) {
            return UUID.fromString(value.asString());
        }
        throw DayOrderException.invalid("idempotencyKey", "must be a UUID");
    }

    @Override
    public String toString() {
        return "SuggestionApplicationRequest[redacted]";
    }
}
