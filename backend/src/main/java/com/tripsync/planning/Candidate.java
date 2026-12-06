package com.tripsync.planning;

/**
 * A real place a suggestion may use. Everything but {@code ref}, {@code interest} and {@code score} is what the
 * provider said; the name has only been cleaned. {@code ref} ("p1", "p2"...) is how a request to the model refers to
 * it, and the only thing of it the model is allowed to return.
 *
 * @param placeId the provider's, exactly, or null
 * @param attribution the provider's own credit of this place; never empty
 * @param subCategory the most specific provider category of the place within its interest
 * @param distanceMeters from the destination's centre, rounded to ten metres
 * @param score the deterministic ranking score (see {@link CandidateRules}); NOT a measure of popularity
 */
public record Candidate(String ref, String name, double latitude, double longitude, String placeId,
        String attribution, Interest interest, String subCategory, int distanceMeters, double score) {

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
