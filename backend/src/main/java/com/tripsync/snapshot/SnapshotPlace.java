package com.tripsync.snapshot;

import com.tripsync.itinerary.Place;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;

/**
 * One place of a destination snapshot: structured CC0 data of one Wikidata item and nothing else. {@code sitelinks} is the
 * number of Wikimedia pages the item has (documentation breadth, not popularity). Labels are untrusted text of an outside
 * source, cleaned to one line each, by language tag. {@code alsoLandmark}: a museum that is also a sight in its own right
 * (see {@link WikidataClassPolicy#LANDMARK_CLASSES}); it stays ONE place.
 */
public record SnapshotPlace(String qid, double latitude, double longitude, Kind kind, int sitelinks, boolean heritage,
        boolean unesco, Map<String, String> labels, boolean alsoLandmark) {

    public enum Kind {
        LANDMARK, MUSEUM
    }

    public static final Pattern QID = Pattern.compile("Q[1-9][0-9]{0,15}");
    public static final int MAX_LABEL = Place.MAX_LOCATION_NAME;
    public static final int MAX_SITELINKS = 100_000;

    /** A place with one classification only. */
    public SnapshotPlace(String qid, double latitude, double longitude, Kind kind, int sitelinks, boolean heritage,
            boolean unesco, Map<String, String> labels) {
        this(qid, latitude, longitude, kind, sitelinks, heritage, unesco, labels, false);
    }

    public SnapshotPlace {
        if (qid == null || !QID.matcher(qid).matches() || !Place.isWithin(latitude, Place.MAX_LATITUDE)
                || !Place.isWithin(longitude, Place.MAX_LONGITUDE) || kind == null || sitelinks < 0 || labels == null
                || labels.isEmpty() || (alsoLandmark && kind != Kind.MUSEUM)) {
            throw new IllegalArgumentException("Invalid snapshot place");
        }
        labels = java.util.Collections.unmodifiableMap(new TreeMap<>(labels));
    }

    /** Places are not for logs. */
    @Override
    public String toString() {
        return "SnapshotPlace[redacted]";
    }
}
