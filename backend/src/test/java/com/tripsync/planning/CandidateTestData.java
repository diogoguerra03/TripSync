package com.tripsync.planning;

import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.FoundPlace;
import java.util.List;

/** Synthetic places around a made-up centre. Nothing here is real provider data. */
final class CandidateTestData {

    static final double LAT = 38.7000;
    static final double LON = -9.1500;
    static final String CREDIT = "© OpenStreetMap contributors";

    private CandidateTestData() {
    }

    /** About {@code meters} east of the centre. */
    static FoundPlace place(String name, String id, double meters, String... categories) {
        double lon = LON + meters / (111_320.0 * Math.cos(Math.toRadians(LAT)));
        return new FoundPlace(name, LAT, lon, id, CREDIT, List.of(categories));
    }

    static FoundPlace at(String name, String id, double lat, double lon, String... categories) {
        return new FoundPlace(name, lat, lon, id, CREDIT, List.of(categories));
    }

    static DestinationMatch match(String name, String country, String type, double lat, double lon, Double confidence) {
        return new DestinationMatch(List.of(name), country, type, lat, lon, confidence);
    }
}
