package com.tripsync.snapshot;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;

/** The metadata of one stored snapshot (the places are read separately). */
public record SnapshotMeta(UUID id, String destinationKey, String status, double centreLatitude, double centreLongitude,
        int radiusMeters, String queryVersion, String classPolicyVersion, List<String> languages, String endpointHost,
        Instant fetchedAt, Instant activatedAt, int placeCount, int rejectedCount, String checksum) {

    public SnapshotMeta {
        languages = List.copyOf(languages);
    }

    /**
     * The checksum a snapshot is stored with: SHA-256 over what decides how it is served (destination, centre, radius,
     * versions, languages, fetch time to the second, place count) and the canonical rows. It detects damage and hand
     * edits; it is not a signature (whoever can write the database can recompute it).
     */
    public static String checksum(String destinationKey, double centreLatitude, double centreLongitude, int radiusMeters,
            String queryVersion, String classPolicyVersion, List<String> languages, Instant fetchedAt,
            List<SnapshotPlace> places) {
        String header = String.join("|", "v2", destinationKey, Double.toString(centreLatitude),
                Double.toString(centreLongitude), Integer.toString(radiusMeters), queryVersion, classPolicyVersion,
                String.join(",", languages), Long.toString(fetchedAt.getEpochSecond()), Integer.toString(places.size()),
                WikidataSnapshotParser.checksum(places));
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(header.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Whether the rows are the ones activated and the metadata is unchanged. */
    public boolean matches(List<SnapshotPlace> places) {
        return places.size() == placeCount && checksum(destinationKey, centreLatitude, centreLongitude, radiusMeters,
                queryVersion, classPolicyVersion, languages, fetchedAt, places).equals(checksum);
    }
}
