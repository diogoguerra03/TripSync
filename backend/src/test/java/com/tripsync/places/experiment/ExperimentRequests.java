package com.tripsync.places.experiment;

import com.tripsync.places.experiment.ExperimentPlan.Bias;
import com.tripsync.places.experiment.ExperimentPlan.Quadrant;
import com.tripsync.places.experiment.ExperimentPlan.Step;
import java.util.List;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The bodies of the experiment's Places requests, built here and nowhere else. This is deliberately NOT the production
 * provider ({@code GeoapifyCandidateProvider} is untouched): the experiment needs a {@code conditions} array, no bias,
 * and square filters, none of which production sends. Pure: the same step and centre give the same bytes.
 */
public final class ExperimentRequests {

    static final double EARTH_RADIUS_METERS = 6_371_008.8;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** A rectangle in degrees. */
    public record Rect(double west, double south, double east, double north) {

        public boolean contains(double latitude, double longitude) {
            double tolerance = 1e-6;
            return latitude >= south - tolerance && latitude <= north + tolerance && longitude >= west - tolerance
                    && longitude <= east + tolerance;
        }
    }

    private ExperimentRequests() {
    }

    /** The request body (JSON bytes) of a step around a centre. The key is never part of it. */
    public static byte[] body(Step step, double centreLatitude, double centreLongitude, int radiusMeters) {
        if (step.categories().isEmpty() || step.categories().size() > 100 || step.limit() < 1 || step.limit() > 500
                || radiusMeters < 1 || Math.abs(centreLatitude) > 85 || Math.abs(centreLongitude) > 180) {
            throw new IllegalArgumentException("Invalid experiment request");
        }
        ObjectNode body = JSON.createObjectNode();
        ArrayNode categories = body.putArray("categories");
        step.categories().forEach(categories::add);
        body.putArray("conditions").add("named");
        ObjectNode filter = body.putObject("filter");
        if (step.quadrant() == null) {
            filter.put("type", "circle").put("lon", centreLongitude).put("lat", centreLatitude).put("radius", radiusMeters);
        } else {
            Rect rect = quadrant(centreLatitude, centreLongitude, radiusMeters, step.quadrant());
            // lon1/lat1 the north-west corner, lon2/lat2 the south-east corner: the provider documents the two
            // corners without naming them, and a wrong guess shows as a refused or empty answer (a stop condition).
            filter.put("type", "rect").put("lon1", rect.west()).put("lat1", rect.north()).put("lon2", rect.east())
                    .put("lat2", rect.south());
        }
        if (step.bias() == Bias.PROXIMITY) {
            body.putObject("bias").put("type", "proximity").put("lon", centreLongitude).put("lat", centreLatitude);
        }
        body.put("limit", step.limit()).put("lang", "en");
        return JSON.writeValueAsBytes(body);
    }

    /**
     * The smallest square, in degrees, that contains one quarter of the circle of {@code radius} metres. Exact on the
     * sphere (not a flat approximation). Refused near the poles and across the antimeridian, where a rectangle in
     * degrees would be wrong.
     */
    public static Rect quadrant(double latitude, double longitude, int radiusMeters, Quadrant quadrant) {
        double angular = radiusMeters / EARTH_RADIUS_METERS;
        double dLat = Math.toDegrees(angular);
        double cos = Math.cos(Math.toRadians(latitude));
        double sinRatio = Math.sin(angular) / cos;
        if (Math.abs(latitude) + dLat >= 85 || sinRatio >= 1) {
            throw new IllegalArgumentException("Too close to a pole for a square filter");
        }
        double dLon = Math.toDegrees(Math.asin(sinRatio));
        if (Math.abs(longitude) + dLon >= 180) {
            throw new IllegalArgumentException("A square filter across the antimeridian is not supported");
        }
        boolean east = quadrant == Quadrant.NE || quadrant == Quadrant.SE;
        boolean north = quadrant == Quadrant.NE || quadrant == Quadrant.NW;
        return new Rect(east ? longitude : longitude - dLon, north ? latitude : latitude - dLat,
                east ? longitude + dLon : longitude, north ? latitude + dLat : latitude);
    }

    /** Metres on the ground between two points (haversine); the same formula as the ranking's. */
    public static double distance(double lat1, double lon1, double lat2, double lon2) {
        double p1 = Math.toRadians(lat1);
        double p2 = Math.toRadians(lat2);
        double dp = p2 - p1;
        double dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
    }

    /** The categories of a body, for tests and logs. */
    static List<String> categoriesOf(byte[] body) {
        List<String> out = new java.util.ArrayList<>();
        JSON.readTree(body).get("categories").forEach(c -> out.add(c.asString()));
        return out;
    }
}
