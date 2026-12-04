package com.tripsync.routing;

import java.util.List;

/** A route as the provider gave it, validated and simplified. Points are [longitude, latitude]. */
record Route(long distanceMeters, long durationSeconds, List<List<Double>> points) {

    Route {
        points = List.copyOf(points);
    }

    @Override
    public String toString() {
        return "Route[redacted]";
    }
}
