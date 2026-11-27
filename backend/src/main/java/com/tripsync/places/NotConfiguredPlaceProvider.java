package com.tripsync.places;

import java.util.List;

/** The provider when no API key is configured. */
final class NotConfiguredPlaceProvider implements PlaceProvider {

    @Override
    public boolean available() {
        return false;
    }

    @Override
    public List<PlaceSuggestion> search(String query, String language, String countryCode) {
        throw new PlaceProviderException(PlaceProviderException.Category.NOT_CONFIGURED);
    }
}
