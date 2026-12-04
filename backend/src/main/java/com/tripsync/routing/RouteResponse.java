package com.tripsync.routing;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** The answer of a route request: one leg for each pair of consecutive activities of the day. */
record RouteResponse(LocalDate date, List<Leg> legs, List<Attribution> attribution) {

    private static final List<Attribution> ATTRIBUTION = List.of(
            new Attribution("Powered by Geoapify", "https://www.geoapify.com/"),
            new Attribution("© OpenStreetMap contributors", "https://www.openstreetmap.org/copyright"));

    enum Status {
        OK,
        /** The provider knows of no way between the two. */
        NO_ROUTE,
        /** One of the two activities has no location. */
        MISSING_LOCATION,
        /** Farther apart than this mode is asked for; nothing was requested. */
        TOO_FAR,
        PROVIDER_ERROR,
        /** Not calculated in time; ask again. */
        BUSY,
        /** The caller's own credit limit. */
        USER_LIMIT,
        /** Everyone's daily budget. */
        DAILY_LIMIT
    }

    record Attribution(String text, String url) {
    }

    /** A GeoJSON LineString. */
    record Geometry(String type, List<List<Double>> coordinates) {

        @Override
        public String toString() {
            return "Geometry[redacted]";
        }
    }

    record Leg(UUID fromActivityId, UUID toActivityId, int fromVersion, int toVersion, RoutingMode mode,
            Status status, Long distanceMeters, Long durationSeconds, Geometry geometry, ScheduleWarning warning,
            Long retryAfterSeconds) {
    }

    static RouteResponse of(LocalDate date, List<Leg> legs) {
        return new RouteResponse(date, List.copyOf(legs), ATTRIBUTION);
    }
}
