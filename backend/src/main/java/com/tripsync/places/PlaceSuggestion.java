package com.tripsync.places;

import com.tripsync.itinerary.Place;

/**
 * One search result, as the API returns it. {@code name}, {@code address} and {@code place} can be sent as they are
 * as {@code locationName}, {@code address} and {@code place} of an activity. {@code category}, {@code resultType},
 * {@code city} and {@code country} only tell similar names apart. Everything but name and place may be null:
 * nothing the provider did not say is made up.
 */
record PlaceSuggestion(String name, String address, String category, String resultType, String city, String country,
        Place place) {

    /** Where someone is going is user data: none of it reaches a log. */
    @Override
    public String toString() {
        return "PlaceSuggestion[redacted]";
    }
}
