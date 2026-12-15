package com.tripsync.places;

import com.tripsync.common.TextRules;
import com.tripsync.itinerary.Place;
import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Turns Geoapify answers into candidates: strict about the shape of the whole answer, tolerant per item. An item that
 * cannot be used safely and credited is dropped and the others are kept; an answer that is not the documented shape
 * fails.
 *
 * <p>Nothing here invents data. A place needs numeric coordinates in range and a {@code name}; the credit is the one
 * the PROVIDER gave for that result ({@code properties.datasource.attribution}, with its license), unchanged. The
 * Places documentation does not show that field; a result without it is dropped, never given a credit made up here
 * (see the live validation). Public for the offline replay of recorded answers; nothing else calls it.
 */
public final class GeoapifyCandidates {

    /** The limit of a Places request of the provider. */
    public static final int MAX_PLACES = 500;
    public static final int MAX_MATCHES = 5;
    private static final int MAX_NAME = Place.MAX_LOCATION_NAME;
    private static final int MAX_CATEGORIES = 40;
    private static final Pattern QID = Pattern.compile("Q[1-9][0-9]{0,15}");
    private static final Pattern CATEGORY = Pattern.compile("[a-z0-9_]+(\\.[a-z0-9_]+){0,6}");

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private GeoapifyCandidates() {
    }

    /** {@code {"results": [...]}} of a geocoding search with {@code format=json}. */
    public static List<DestinationMatch> destinations(byte[] body) {
        JsonNode results = root(body, "results");
        List<DestinationMatch> matches = new ArrayList<>();
        for (JsonNode result : results) {
            DestinationMatch match = result.isObject() ? destination(result) : null;
            if (match != null) {
                matches.add(match);
                if (matches.size() == MAX_MATCHES) {
                    break;
                }
            }
        }
        return List.copyOf(matches);
    }

    private static DestinationMatch destination(JsonNode result) {
        Double latitude = number(result.get("lat"), Place.MAX_LATITUDE);
        Double longitude = number(result.get("lon"), Place.MAX_LONGITUDE);
        String country = text(result, "country_code", 10);
        String type = text(result, "result_type", 30);
        if (latitude == null || longitude == null || country == null || country.length() != 2 || type == null) {
            return null;
        }
        List<String> names = new ArrayList<>();
        for (String field : List.of("name", "city", "address_line1")) {
            String name = text(result, field, MAX_NAME);
            if (name != null && !names.contains(name)) {
                names.add(name);
            }
        }
        if (names.isEmpty()) {
            return null;
        }
        JsonNode rank = result.get("rank");
        Double confidence = rank != null && rank.isObject() ? number(rank.get("confidence"), 1) : null;
        return new DestinationMatch(names, country.toLowerCase(java.util.Locale.ROOT), type.toLowerCase(java.util.Locale.ROOT),
                latitude, longitude, confidence != null && confidence >= 0 ? confidence : null);
    }

    /** A GeoJSON {@code FeatureCollection} of a Places request. */
    public static PlacesAnswer places(byte[] body) {
        JsonNode features = root(body, "features");
        List<FoundPlace> places = new ArrayList<>();
        int returned = 0;
        for (JsonNode feature : features) {
            returned++;
            if (returned > MAX_PLACES) {
                continue; // counted, not read
            }
            JsonNode properties = feature.isObject() ? feature.get("properties") : null;
            FoundPlace place = properties != null && properties.isObject() ? place(properties) : null;
            if (place != null) {
                places.add(place);
            }
        }
        return new PlacesAnswer(places, returned);
    }

    private static FoundPlace place(JsonNode properties) {
        Double latitude = number(properties.get("lat"), Place.MAX_LATITUDE);
        Double longitude = number(properties.get("lon"), Place.MAX_LONGITUDE);
        String name = text(properties, "name", MAX_NAME);
        // The provider's own credit of this result, exactly: never one made up here.
        String attribution = GeoapifyResults.attribution(properties.get("datasource"));
        if (latitude == null || longitude == null || name == null || attribution == null) {
            return null;
        }
        return new FoundPlace(name, latitude, longitude, GeoapifyResults.exact(properties.get("place_id"),
                Place.MAX_PLACE_ID), attribution, categories(properties.get("categories")),
                wikipedia(properties.get("wiki_and_media")), hasText(properties.get("website")),
                properties.get("heritage") != null && properties.get("heritage").isObject()
                        && properties.get("heritage").size() > 0)
                .withWikidataId(wikidataId(properties.get("wiki_and_media")));
    }

    /**
     * The QID of the place's Wikidata item when the answer says one in the strict form {@code Q} and digits (nothing
     * else is read from it). Kept in memory for the exact duplicate check against Wikidata places; never stored.
     */
    private static String wikidataId(JsonNode media) {
        JsonNode value = media != null && media.isObject() ? media.get("wikidata") : null;
        String text = value != null && value.isString() ? value.asString().strip() : null;
        return text != null && QID.matcher(text).matches() ? text : null;
    }

    /** Whether the place links to Wikipedia or Wikidata. The text is not read beyond being a non-blank string. */
    private static boolean wikipedia(JsonNode media) {
        return media != null && media.isObject() && (hasText(media.get("wikipedia")) || hasText(media.get("wikidata")));
    }

    private static boolean hasText(JsonNode node) {
        return node != null && node.isString() && !node.asString().isBlank();
    }

    private static List<String> categories(JsonNode categories) {
        List<String> keys = new ArrayList<>();
        if (categories != null && categories.isArray()) {
            for (JsonNode category : categories) {
                if (keys.size() < MAX_CATEGORIES) {
                    // Keys only look like keys: whatever else is there is not read.
                    String key = category.isString() ? category.asString() : null;
                    if (key != null && key.length() <= 80 && CATEGORY.matcher(key).matches() && !keys.contains(key)) {
                        keys.add(key);
                    }
                }
            }
        }
        return keys;
    }

    private static JsonNode root(byte[] body, String field) {
        JsonNode array;
        try {
            JsonNode root = JSON.readTree(body);
            array = root == null || !root.isObject() ? null : root.get(field);
        } catch (JacksonException e) {
            throw new CandidateProviderException(CandidateProviderException.Category.MALFORMED);
        }
        if (array == null || !array.isArray()) {
            throw new CandidateProviderException(CandidateProviderException.Category.MALFORMED);
        }
        return array;
    }

    private static Double number(JsonNode value, double limit) {
        if (value == null || !value.isNumber()) {
            return null;
        }
        double number;
        try {
            number = value.doubleValue();
        } catch (JacksonException e) {
            return null;
        }
        return Place.isWithin(number, limit) ? number : null;
    }

    private static String text(JsonNode node, String field, int max) {
        JsonNode value = node.get(field);
        return value != null && value.isString() ? TextRules.sanitizeLine(value.asString(), max) : null;
    }
}
