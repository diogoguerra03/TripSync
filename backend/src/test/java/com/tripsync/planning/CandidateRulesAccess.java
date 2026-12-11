package com.tripsync.planning;

/** Test access to the package-private name check of the candidate rules. */
public final class CandidateRulesAccess {

    private CandidateRulesAccess() {
    }

    /** Metres between two points. */
    public static double distance(double lat1, double lon1, double lat2, double lon2) {
        return CandidateRules.distance(lat1, lon1, lat2, lon2);
    }

    public static boolean acceptableName(String name) {
        return CandidateRules.acceptableName(name);
    }
}
