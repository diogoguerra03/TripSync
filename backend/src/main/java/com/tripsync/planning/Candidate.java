package com.tripsync.planning;

import com.tripsync.itinerary.PlaceSource;
import java.util.Map;

/**
 * A real place a suggestion may use. Everything but {@code ref}, {@code interest} and {@code score} is what the
 * provider said; the name has only been cleaned. {@code ref} ("p1", "p2"...) is how a request to the model refers to
 * it, and the only thing of it the model is allowed to return.
 *
 * @param placeId the provider's, exactly, or null (a Wikidata place: its QID)
 * @param source which provider the place came from; it is what an activity made from it says as its location source
 * @param wikidataId the QID of the place's Wikidata item when known, or null
 * @param labels the Wikidata labels by language (cleaned lines), empty for a place that has none; {@code name} is the one
 *     chosen for the reader
 * @param sitelinks the Wikidata item's Wikimedia page count: documentation breadth, NOT popularity; 0 when unknown
 * @param attribution the provider's own credit of this place; never empty
 * @param subCategory the most specific provider category of the place within its interest
 * @param distanceMeters from the destination's centre, rounded to ten metres
 * @param score the deterministic ranking score (see {@link CandidateRules}); NOT a measure of popularity
 */
public record Candidate(String ref, String name, double latitude, double longitude, String placeId,
        String attribution, Interest interest, String subCategory, int distanceMeters, double score,
        PlaceSource source, String wikidataId, Map<String, String> labels, int sitelinks) {

    public Candidate {
        source = source == null ? PlaceSource.GEOAPIFY : source;
        labels = labels == null || labels.isEmpty() ? Map.of()
                : java.util.Collections.unmodifiableMap(new java.util.TreeMap<>(labels)); // stable iteration order
    }

    /** A candidate of the Geoapify provider without Wikidata data. */
    public Candidate(String ref, String name, double latitude, double longitude, String placeId, String attribution,
            Interest interest, String subCategory, int distanceMeters, double score) {
        this(ref, name, latitude, longitude, placeId, attribution, interest, subCategory, distanceMeters, score,
                PlaceSource.GEOAPIFY, null, Map.of(), 0);
    }

    /** Where the place is, in coarse words, for the model: it never needs the exact distance. */
    public String distanceBand() {
        if (distanceMeters < 1_000) {
            return "under 1 km";
        }
        if (distanceMeters < 3_000) {
            return "1 to 3 km";
        }
        if (distanceMeters < 6_000) {
            return "3 to 6 km";
        }
        return "over 6 km";
    }

    /** Places are not for logs. */
    @Override
    public String toString() {
        return "Candidate[" + ref + "]";
    }
}
