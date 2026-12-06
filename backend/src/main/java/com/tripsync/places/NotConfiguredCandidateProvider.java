package com.tripsync.places;

import java.time.Duration;
import java.util.List;

/** Used when candidates are switched off or there is no key: nothing is sent and nothing is spent. */
final class NotConfiguredCandidateProvider implements CandidateProvider {

    @Override
    public boolean available() {
        return false;
    }

    @Override
    public List<DestinationMatch> findDestination(String city, String countryCode, Duration timeout) {
        throw new CandidateProviderException(CandidateProviderException.Category.NOT_CONFIGURED);
    }

    @Override
    public PlacesAnswer findPlaces(List<String> categories, double latitude, double longitude, int radiusMeters,
            int limit, Duration timeout) {
        throw new CandidateProviderException(CandidateProviderException.Category.NOT_CONFIGURED);
    }
}
