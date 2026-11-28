package com.tripsync.cover;

import com.tripsync.common.TextRules;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The bodies of the cover endpoints, parsed by the service after authorization, from bytes. Other properties are
 * ignored: no URL or provider parameter of a client is ever read.
 */
final class CoverRequests {

    static final int MAX_BODY_BYTES = 4 * 1024;
    static final int MIN_QUERY = 2;
    static final int MAX_QUERY = 100;

    /** @param query normalised like a line of text, runs of spaces made one; {@code page} is 1 when absent */
    record Search(String query, int page) {
        /** What someone searches for is user data: it reaches no log. */
        @Override
        public String toString() {
            return "Search[redacted]";
        }
    }

    private CoverRequests() {
    }

    static Search search(ObjectMapper json, byte[] body) {
        JsonNode root = object(json, body);
        String query = query(root.get("query"));
        JsonNode page = root.get("page");
        if (page == null || page.isNull()) {
            return new Search(query, 1);
        }
        if (!page.isIntegralNumber() || !page.canConvertToInt() || page.intValue() < 1
                || page.intValue() > CoverProvider.MAX_PAGE) {
            throw CoverException.invalid("page", "must be a whole number from 1 to " + CoverProvider.MAX_PAGE);
        }
        return new Search(query, page.intValue());
    }

    static String photoId(ObjectMapper json, byte[] body) {
        JsonNode value = object(json, body).get("photoId");
        if (value == null || value.isNull()) {
            throw CoverException.invalid("photoId", "is required");
        }
        if (!value.isString() || !UnsplashResults.PHOTO_ID.matcher(value.asString()).matches()) {
            throw CoverException.invalid("photoId", "is not a photo id");
        }
        return value.asString();
    }

    private static String query(JsonNode value) {
        if (value == null || value.isNull()) {
            throw CoverException.invalid("query", "is required");
        }
        if (!value.isString()) {
            throw CoverException.invalid("query", "must be a string");
        }
        String query = TextRules.normalizeLine(value.asString()).replaceAll(" {2,}", " ");
        if (query.codePointCount(0, query.length()) < MIN_QUERY) {
            throw CoverException.invalid("query", "must be at least " + MIN_QUERY + " characters");
        }
        String problem = TextRules.lineProblem(query, MAX_QUERY);
        if (problem != null) {
            throw CoverException.invalid("query", problem);
        }
        return query;
    }

    private static JsonNode object(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw CoverException.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw CoverException.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw CoverException.malformedBody();
        }
        return root;
    }
}
