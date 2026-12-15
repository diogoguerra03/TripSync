package com.tripsync.places;

import com.tripsync.itinerary.PlaceSource;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * Where candidate places come from: a destination search and a search by category around a point. One real
 * implementation, {@link GeoapifyCandidateProvider}. Each method is ONE request to the provider, never retried, and
 * its caller holds no database transaction.
 *
 * <p>What it returns is what the provider said and passed the checks of the parser; it is not yet ranked, filtered by
 * the trip or checked for duplicates (see {@code com.tripsync.planning.CandidateRules}).
 */
public interface CandidateProvider {

    /** The most places one Places request can be asked for. The provider charges one credit for each 20. */
    int PLACES_PER_CREDIT = 20;

    /** False when there is nothing to call: the caller then spends no quota. */
    boolean available();

    /**
     * One geocoding search of a city, restricted to a country. One credit.
     *
     * @param city as the trip has it; only this and the country leave the application
     * @param countryCode two letters
     * @param timeout the longest the whole exchange may take
     * @return at most five matches, possibly none
     * @throws CandidateProviderException no usable answer
     */
    List<DestinationMatch> findDestination(String city, String countryCode, Duration timeout);

    /**
     * One Places request: places of any of the categories within a radius of a point, nearest first. One credit for
     * every {@value #PLACES_PER_CREDIT} places asked for.
     *
     * @param categories documented category keys of the provider
     * @param limit 1 to 500
     * @throws CandidateProviderException no usable answer
     */
    PlacesAnswer findPlaces(List<String> categories, double latitude, double longitude, int radiusMeters, int limit,
            Duration timeout);

    /**
     * A place of an answer, as the provider gave it. {@code placeId} and every category may be absent.
     *
     * <p>The three flags are presence checks of provider metadata and nothing else (the text of the metadata is never
     * kept): {@code wikipedia} when the place links to Wikipedia or Wikidata, {@code website} when it lists a website,
     * {@code heritage} when it carries a heritage listing. They say that a place is documented, not that it is popular
     * or verified.
     *
     * <p>{@code source} says which provider the place came from ({@code placeId} is that provider's identifier: a Geoapify
     * {@code place_id} or a Wikidata QID); {@code wikidataId} is the QID when known, whatever the source; {@code labels}
     * are the names by language of a Wikidata place; {@code sitelinks} is how many Wikimedia pages the Wikidata item has:
     * documentation breadth, NOT popularity. All of it is untrusted data of an outside source.
     */
    record FoundPlace(String name, double latitude, double longitude, String placeId, String attribution,
            List<String> categories, boolean wikipedia, boolean website, boolean heritage, PlaceSource source,
            String wikidataId, Map<String, String> labels, int sitelinks) {

        public FoundPlace {
            categories = List.copyOf(categories);
            source = source == null ? PlaceSource.GEOAPIFY : source;
            labels = labels == null || labels.isEmpty() ? Map.of()
                : java.util.Collections.unmodifiableMap(new java.util.TreeMap<>(labels)); // stable iteration order
            sitelinks = Math.max(0, sitelinks);
        }

        /**
         * A place of the Geoapify provider with metadata flags and, when its answer carried one, the QID of its Wikidata
         * item (kept in memory only; it makes the exact cross-provider duplicate check possible).
         */
        public FoundPlace(String name, double latitude, double longitude, String placeId, String attribution,
                List<String> categories, boolean wikipedia, boolean website, boolean heritage) {
            this(name, latitude, longitude, placeId, attribution, categories, wikipedia, website, heritage,
                    PlaceSource.GEOAPIFY, null, Map.of(), 0);
        }

        /** A place without metadata flags. */
        public FoundPlace(String name, double latitude, double longitude, String placeId, String attribution,
                List<String> categories) {
            this(name, latitude, longitude, placeId, attribution, categories, false, false, false);
        }

        /** The same place of Geoapify with the QID of its Wikidata item. */
        public FoundPlace withWikidataId(String qid) {
            return new FoundPlace(name, latitude, longitude, placeId, attribution, categories, wikipedia, website,
                    heritage, source, qid, labels, sitelinks);
        }

        /** Names and positions of places are not for logs. */
        @Override
        public String toString() {
            return "FoundPlace[redacted]";
        }
    }

    /**
     * What a Places request returned. {@code returned} is how many places the provider sent, which is what it charges
     * for; {@code places} are the ones that could be used (a place that cannot be shown safely and credited is left
     * out, the others are kept).
     */
    record PlacesAnswer(List<FoundPlace> places, int returned) {

        public PlacesAnswer {
            places = List.copyOf(places);
        }

        @Override
        public String toString() {
            return "PlacesAnswer[returned=" + returned + ", usable=" + places.size() + "]";
        }
    }

    /**
     * A city of a destination search. {@code names} are the names the match is known by (as cleaned lines);
     * {@code confidence} is the provider's, 0 to 1, or null.
     */
    record DestinationMatch(List<String> names, String countryCode, String resultType, double latitude,
            double longitude, Double confidence) {

        public DestinationMatch {
            names = List.copyOf(names);
        }

        @Override
        public String toString() {
            return "DestinationMatch[redacted]";
        }
    }
}
