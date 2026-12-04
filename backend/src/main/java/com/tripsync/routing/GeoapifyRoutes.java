package com.tripsync.routing;

import static com.tripsync.routing.RoutingProviderException.Category.MALFORMED;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Reads a Geoapify routing answer (GeoJSON). Anything unexpected is MALFORMED; nothing of it is quoted. */
final class GeoapifyRoutes {

    static final int MAX_RAW_POINTS = 100_000;
    static final int MAX_POINTS = 500;
    private static final double MAX_DISTANCE_METERS = 50_000_000;
    private static final double MAX_DURATION_SECONDS = 30 * 24 * 3600;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** What the provider's 400 says when there is no way between two valid points. */
    private static final List<String> NO_ROUTE = List.of(
            "no suitable edges", "no path could be found", "cannot reach destination", "distance exceeds");

    private GeoapifyRoutes() {
    }

    static boolean saysNoRoute(byte[] body) {
        try {
            JsonNode message = JSON.readTree(body).path("message");
            if (!message.isString()) {
                return false;
            }
            String text = message.asString().toLowerCase(Locale.ROOT);
            return NO_ROUTE.stream().anyMatch(text::contains);
        } catch (JacksonException e) {
            return false;
        }
    }

    static Route parse(byte[] body) {
        JsonNode root;
        try {
            root = JSON.readTree(body);
        } catch (JacksonException e) {
            throw malformed();
        }
        JsonNode features = root.path("features");
        if (!features.isArray() || features.size() < 1) {
            throw malformed();
        }
        JsonNode properties = features.get(0).path("properties");
        // Metres are the default; an answer in other units must not be read as metres.
        JsonNode units = properties.path("distance_units");
        if (!units.isMissingNode() && !(units.isString() && "meters".equals(units.asString()))) {
            throw malformed();
        }
        long distance = amount(properties.path("distance"), MAX_DISTANCE_METERS);
        long duration = amount(properties.path("time"), MAX_DURATION_SECONDS);
        return new Route(distance, duration, simplify(line(features.get(0).path("geometry")), MAX_POINTS));
    }

    private static long amount(JsonNode value, double max) {
        if (!value.isNumber()) {
            throw malformed();
        }
        double number = value.asDouble();
        if (!(number >= 0 && number <= max)) {
            throw malformed();
        }
        return Math.round(number);
    }

    /** Two waypoints make one line; more would be an answer to another question. */
    private static List<double[]> line(JsonNode geometry) {
        String type = geometry.path("type").isString() ? geometry.path("type").asString() : "";
        JsonNode coordinates = geometry.path("coordinates");
        if ("MultiLineString".equals(type)) {
            if (!coordinates.isArray() || coordinates.size() != 1) {
                throw malformed();
            }
            coordinates = coordinates.get(0);
        } else if (!"LineString".equals(type)) {
            throw malformed();
        }
        if (!coordinates.isArray() || coordinates.size() < 2 || coordinates.size() > MAX_RAW_POINTS) {
            throw malformed();
        }
        List<double[]> points = new ArrayList<>(coordinates.size());
        for (JsonNode pair : coordinates) {
            if (!pair.isArray() || pair.size() != 2 || !pair.get(0).isNumber() || !pair.get(1).isNumber()) {
                throw malformed();
            }
            double longitude = pair.get(0).asDouble();
            double latitude = pair.get(1).asDouble();
            if (!(longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90)) {
                throw malformed();
            }
            points.add(new double[] {longitude, latitude});
        }
        return points;
    }

    /** Douglas-Peucker, coarser until the line fits; both ends are always kept. */
    static List<List<Double>> simplify(List<double[]> points, int max) {
        List<double[]> kept = points;
        for (double tolerance = 0.000_01; kept.size() > max; tolerance *= 2) {
            kept = douglasPeucker(points, tolerance);
        }
        return kept.stream().map(p -> List.of(sixDecimals(p[0]), sixDecimals(p[1]))).toList();
    }

    private static List<double[]> douglasPeucker(List<double[]> points, double tolerance) {
        boolean[] keep = new boolean[points.size()];
        keep[0] = true;
        keep[points.size() - 1] = true;
        ArrayList<int[]> spans = new ArrayList<>();
        spans.add(new int[] {0, points.size() - 1});
        // Bounds the work on a hostile line, where every split is uneven and the cost grows with the square.
        long budget = 40L * MAX_RAW_POINTS;
        while (!spans.isEmpty()) {
            int[] span = spans.remove(spans.size() - 1);
            double farthest = 0;
            int index = -1;
            budget -= span[1] - span[0];
            if (budget < 0) {
                throw malformed();
            }
            for (int i = span[0] + 1; i < span[1]; i++) {
                double d = distanceToSegment(points.get(i), points.get(span[0]), points.get(span[1]));
                if (d > farthest) {
                    farthest = d;
                    index = i;
                }
            }
            if (farthest > tolerance) {
                keep[index] = true;
                spans.add(new int[] {span[0], index});
                spans.add(new int[] {index, span[1]});
            }
        }
        List<double[]> out = new ArrayList<>();
        for (int i = 0; i < keep.length; i++) {
            if (keep[i]) {
                out.add(points.get(i));
            }
        }
        return out;
    }

    private static double distanceToSegment(double[] p, double[] a, double[] b) {
        double dx = b[0] - a[0];
        double dy = b[1] - a[1];
        double length = dx * dx + dy * dy;
        double t = length == 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length));
        return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    }

    private static double sixDecimals(double value) {
        return Math.round(value * 1_000_000) / 1_000_000.0;
    }

    private static RoutingProviderException malformed() {
        return new RoutingProviderException(MALFORMED);
    }
}
