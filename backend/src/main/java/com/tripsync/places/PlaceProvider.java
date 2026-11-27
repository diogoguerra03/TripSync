package com.tripsync.places;

import java.util.List;

/** Where place suggestions come from. One real implementation: {@link GeoapifyPlaceProvider}. */
interface PlaceProvider {

    /** False when there is nothing to call: the caller then spends no quota. */
    boolean available();

    /**
     * One request to the provider, never retried. The caller holds no transaction.
     *
     * @param query validated and normalised
     * @param language ISO 639-1
     * @param countryCode two lower-case letters to rank first (never a restriction), or null
     * @return at most five suggestions, possibly none
     * @throws PlaceProviderException no usable answer
     */
    List<PlaceSuggestion> search(String query, String language, String countryCode);
}
