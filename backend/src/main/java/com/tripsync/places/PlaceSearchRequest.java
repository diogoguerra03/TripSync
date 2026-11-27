package com.tripsync.places;

import com.tripsync.common.TextRules;
import java.util.Locale;
import java.util.Set;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The body of a search: {@code {"query": "...", "language": "en"}}. Parsed by the service after authorization, from
 * bytes. Other properties are ignored: nothing but these two reaches the provider. The query is normalised like a
 * line of text, with runs of spaces made one, and must then be 3 to 100 characters. The language is optional (en)
 * and an ISO 639-1 code in lower case.
 */
record PlaceSearchRequest(String query, String language) {

    static final int MAX_BODY_BYTES = 4 * 1024;
    static final int MIN_QUERY = 3;
    static final int MAX_QUERY = 100;
    static final String DEFAULT_LANGUAGE = "en";

    private static final Set<String> LANGUAGES = Set.of(Locale.getISOLanguages());

    static PlaceSearchRequest parse(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw PlaceSearchException.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw PlaceSearchException.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw PlaceSearchException.malformedBody();
        }
        return new PlaceSearchRequest(query(root.get("query")), language(root.get("language")));
    }

    private static String query(JsonNode value) {
        if (value == null || value.isNull()) {
            throw PlaceSearchException.invalid("query", "is required");
        }
        if (!value.isString()) {
            throw PlaceSearchException.invalid("query", "must be a string");
        }
        String query = TextRules.normalizeLine(value.asString()).replaceAll(" {2,}", " ");
        if (query.codePointCount(0, query.length()) < MIN_QUERY) {
            throw PlaceSearchException.invalid("query", "must be at least " + MIN_QUERY + " characters");
        }
        String problem = TextRules.lineProblem(query, MAX_QUERY);
        if (problem != null) {
            throw PlaceSearchException.invalid("query", problem);
        }
        return query;
    }

    private static String language(JsonNode value) {
        if (value == null || value.isNull()) {
            return DEFAULT_LANGUAGE;
        }
        if (!value.isString() || !LANGUAGES.contains(value.asString())) {
            throw PlaceSearchException.invalid("language", "must be a two-letter ISO 639-1 code in lower case");
        }
        return value.asString();
    }

    /** What someone searches for is user data: it reaches no log. */
    @Override
    public String toString() {
        return "PlaceSearchRequest[redacted]";
    }
}
