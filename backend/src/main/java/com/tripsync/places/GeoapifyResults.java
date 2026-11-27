package com.tripsync.places;

import com.tripsync.common.TextRules;
import com.tripsync.itinerary.Place;
import com.tripsync.itinerary.PlaceSource;
import java.util.ArrayList;
import java.util.List;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Turns a Geoapify {@code format=json} autocomplete answer into suggestions. A result that cannot be shown safely
 * and credited is dropped and the others are kept; only an answer that is not {@code {"results": [...]}} fails.
 *
 * <p>Per result: coordinates must be numbers in range; {@code datasource.attribution} (with its license in
 * parentheses when given) must be an acceptable line of at most 300 characters as it stands, never cut or cleaned;
 * {@code place_id} is kept exactly or, if it cannot be stored, left out. The descriptive texts are cleaned and cut
 * with {@link TextRules#sanitizeLine}. The name is {@code name}, else {@code address_line1}, else the formatted
 * address.
 */
final class GeoapifyResults {

    static final int MAX_RESULTS = 5;
    private static final int MAX_DETAIL = 100;

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private GeoapifyResults() {
    }

    static List<PlaceSuggestion> parse(byte[] body) {
        JsonNode results;
        try {
            JsonNode root = JSON.readTree(body);
            results = root == null ? null : root.get("results");
        } catch (JacksonException e) {
            throw new PlaceProviderException(PlaceProviderException.Category.MALFORMED);
        }
        if (results == null || !results.isArray()) {
            throw new PlaceProviderException(PlaceProviderException.Category.MALFORMED);
        }
        List<PlaceSuggestion> suggestions = new ArrayList<>();
        for (JsonNode result : results) {
            PlaceSuggestion suggestion = result.isObject() ? suggestion(result) : null;
            if (suggestion != null) {
                suggestions.add(suggestion);
                if (suggestions.size() == MAX_RESULTS) {
                    break;
                }
            }
        }
        return List.copyOf(suggestions);
    }

    private static PlaceSuggestion suggestion(JsonNode result) {
        Double latitude = coordinate(result.get("lat"), Place.MAX_LATITUDE);
        Double longitude = coordinate(result.get("lon"), Place.MAX_LONGITUDE);
        String attribution = attribution(result.get("datasource"));
        if (latitude == null || longitude == null || attribution == null) {
            return null;
        }
        String address = clean(result, "formatted", Place.MAX_ADDRESS);
        String name = clean(result, "name", Place.MAX_LOCATION_NAME);
        if (name == null) {
            name = clean(result, "address_line1", Place.MAX_LOCATION_NAME);
        }
        if (name == null) {
            name = TextRules.sanitizeLine(address, Place.MAX_LOCATION_NAME);
        }
        if (name == null) {
            return null;
        }
        Place place = new Place(latitude, longitude, PlaceSource.GEOAPIFY, placeId(result), attribution);
        return new PlaceSuggestion(name, address, clean(result, "category", MAX_DETAIL),
                clean(result, "result_type", MAX_DETAIL), clean(result, "city", MAX_DETAIL),
                clean(result, "country", MAX_DETAIL), place);
    }

    private static Double coordinate(JsonNode value, double limit) {
        if (value == null || !value.isNumber()) {
            return null;
        }
        double number;
        try {
            number = value.doubleValue();
        } catch (JacksonException e) {
            return null; // an integer too large for a double
        }
        return Place.isWithin(number, limit) ? number : null;
    }

    /** The credit of the data this one result comes from (OpenStreetMap, GeoNames...), or null: then no result. */
    private static String attribution(JsonNode datasource) {
        if (datasource == null || !datasource.isObject()) {
            return null;
        }
        String credit = exact(datasource.get("attribution"), Place.MAX_ATTRIBUTION);
        if (credit == null) {
            return null;
        }
        JsonNode license = datasource.get("license");
        if (license == null || license.isNull()) {
            return credit;
        }
        String name = exact(license, Place.MAX_ATTRIBUTION);
        return name == null ? null : exact(credit + " (" + name + ")", Place.MAX_ATTRIBUTION);
    }

    private static String placeId(JsonNode result) {
        return exact(result.get("place_id"), Place.MAX_PLACE_ID);
    }

    private static String exact(JsonNode value, int max) {
        return value != null && value.isString() ? exact(value.asString(), max) : null;
    }

    /** The text unchanged, if an activity would accept it as it is; else null. */
    private static String exact(String text, int max) {
        return !text.isEmpty() && TextRules.lineProblem(text, max) == null ? text : null;
    }

    private static String clean(JsonNode result, String field, int max) {
        JsonNode value = result.get(field);
        return value != null && value.isString() ? TextRules.sanitizeLine(value.asString(), max) : null;
    }
}
