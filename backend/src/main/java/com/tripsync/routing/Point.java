package com.tripsync.routing;

/**
 * A position rounded to five decimals (about a metre), which is what is compared, cached and sent to the provider.
 */
public record Point(long latitudeE5, long longitudeE5) {

    private static final double EARTH_RADIUS_METERS = 6_371_000;

    public static Point of(double latitude, double longitude) {
        return new Point(Math.round(latitude * 100_000), Math.round(longitude * 100_000));
    }

    double latitude() {
        return latitudeE5 / 100_000.0;
    }

    double longitude() {
        return longitudeE5 / 100_000.0;
    }

    /** Great-circle distance. */
    public double metersTo(Point other) {
        double lat = Math.toRadians(other.latitude() - latitude());
        double lon = Math.toRadians(other.longitude() - longitude());
        double a = Math.pow(Math.sin(lat / 2), 2) + Math.cos(Math.toRadians(latitude()))
                * Math.cos(Math.toRadians(other.latitude())) * Math.pow(Math.sin(lon / 2), 2);
        return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
    }

    @Override
    public String toString() {
        return "Point[redacted]";
    }
}
