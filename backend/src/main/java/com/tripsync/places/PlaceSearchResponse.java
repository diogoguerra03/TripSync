package com.tripsync.places;

import java.util.ArrayList;
import java.util.List;

/**
 * 200 of a search. {@code attribution} must be shown, with its links, wherever the items are: the provider requires
 * its own credit on the free plan and OpenStreetMap's always; GeoNames is added, with its link (CC BY), when an item
 * comes from it. Each item's {@code place.attribution} names the source of that one result, and is what is stored
 * with it.
 */
record PlaceSearchResponse(List<PlaceSuggestion> items, List<Credit> attribution) {

    record Credit(String text, String url) {
    }

    private static final List<Credit> CREDITS = List.of(
            new Credit("Powered by Geoapify", "https://www.geoapify.com/"),
            new Credit("© OpenStreetMap contributors", "https://www.openstreetmap.org/copyright"));

    private static final Credit GEONAMES = new Credit("GeoNames (CC BY 4.0)", "https://www.geonames.org/");

    static PlaceSearchResponse of(List<PlaceSuggestion> items) {
        if (items.stream().noneMatch(item -> item.place().attribution().startsWith("GeoNames"))) {
            return new PlaceSearchResponse(items, CREDITS);
        }
        List<Credit> credits = new ArrayList<>(CREDITS);
        credits.add(GEONAMES);
        return new PlaceSearchResponse(items, List.copyOf(credits));
    }

    /** Spring MVC logs what it writes at DEBUG: no places there. */
    @Override
    public String toString() {
        return "PlaceSearchResponse[redacted]";
    }
}
