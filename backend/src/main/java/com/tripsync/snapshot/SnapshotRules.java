package com.tripsync.snapshot;

import java.util.ArrayList;
import java.util.List;

/**
 * Whether a parsed answer is good enough to become a destination's active snapshot. Pure. A refused answer changes
 * nothing: the active snapshot stays.
 *
 * <p>Refused when: fewer than {@code minPlaces} usable places (an empty or nearly empty answer is a failure, not a
 * destination without landmarks); more than half of the rows dropped (the answer is not what the query asked for);
 * or, with an active snapshot of {@code activeCount} places, fewer than {@code regressionFloor} of its size (a refresh
 * must not silently lose most of what we had); more rows than the query's limit (the service did not do what was asked,
 * and a snapshot bigger than the reader's cap would never be served); or more than a tenth of the places outside the
 * radius that was asked (a unit or position error of the service, which would put places far from the destination).
 * The answer reaching the query's row limit is reported, not refused: the rows are cut by documentation breadth, which is
 * what the selection uses.
 */
public final class SnapshotRules {

    public static final int MIN_PLACES = 10;
    public static final double MAX_REJECTED_SHARE = 0.5;
    public static final double REGRESSION_FLOOR = 0.5;
    public static final double MAX_OUTSIDE_SHARE = 0.1;

    public record Verdict(boolean accepted, List<String> reasons, boolean limitReached) {
    }

    private SnapshotRules() {
    }

    /**
     * @param activeCount the places of the destination's active snapshot, or 0 when there is none
     * @param queryLimit the LIMIT of the query that was asked
     */
    public static Verdict check(WikidataSnapshotParser.Parsed parsed, int activeCount, int queryLimit) {
        return check(parsed, activeCount, queryLimit, Double.NaN, Double.NaN, 0);
    }

    /** As above, and the places must lie (but for a tenth of them) within the radius of the centre that was asked. */
    public static Verdict check(WikidataSnapshotParser.Parsed parsed, int activeCount, int queryLimit,
            double centreLatitude, double centreLongitude, int radiusMeters) {
        List<String> reasons = new ArrayList<>();
        if (parsed.rows() > queryLimit) {
            reasons.add("TOO_MANY_ROWS");
        }
        if (radiusMeters > 0 && !parsed.places().isEmpty()) {
            double limit = radiusMeters * 1.05 + 100;
            long outside = parsed.places().stream().filter(p -> metres(centreLatitude, centreLongitude, p.latitude(),
                    p.longitude()) > limit).count();
            if (outside > MAX_OUTSIDE_SHARE * parsed.places().size()) {
                reasons.add("PLACES_OUTSIDE_RADIUS");
            }
        }
        if (parsed.places().size() < MIN_PLACES) {
            reasons.add("TOO_FEW_PLACES");
        }
        if (parsed.rows() > 0 && parsed.rejectedTotal() > MAX_REJECTED_SHARE * parsed.rows()) {
            reasons.add("TOO_MANY_REJECTED_ROWS");
        }
        if (activeCount > 0 && parsed.places().size() < REGRESSION_FLOOR * activeCount) {
            reasons.add("REGRESSION_AGAINST_ACTIVE");
        }
        return new Verdict(reasons.isEmpty(), List.copyOf(reasons), parsed.rows() >= queryLimit);
    }

    private static double metres(double lat1, double lon1, double lat2, double lon2) {
        double p1 = Math.toRadians(lat1);
        double p2 = Math.toRadians(lat2);
        double dp = p2 - p1;
        double dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
    }
}
