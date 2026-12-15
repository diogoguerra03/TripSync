package com.tripsync.snapshot;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Where destination snapshots are stored. The implementation is {@link JdbcSnapshotStore}; tests may use another. The
 * contract of {@link #activate}: all or nothing. A refused or failed activation changes nothing, so the active snapshot of
 * the destination is still what it was, and at most one ACTIVE and one PREVIOUS snapshot exist per destination.
 */
public interface SnapshotStore extends SnapshotReads {

    /** What is activated: the answer's places and how it was obtained. */
    record Draft(String destinationKey, double centreLatitude, double centreLongitude, int radiusMeters,
            String queryVersion, String classPolicyVersion, List<String> languages, String endpointHost, Instant fetchedAt,
            int rejectedCount, int queryLimit, String attribution, WikidataSnapshotParser.Parsed parsed,
            double sameLocationMeters, boolean replaceLocation) {

        /** A draft that never replaces a snapshot of another location with the same destination key. */
        public Draft(String destinationKey, double centreLatitude, double centreLongitude, int radiusMeters,
                String queryVersion, String classPolicyVersion, List<String> languages, String endpointHost,
                Instant fetchedAt, int rejectedCount, int queryLimit, String attribution,
                WikidataSnapshotParser.Parsed parsed) {
            this(destinationKey, centreLatitude, centreLongitude, radiusMeters, queryVersion, classPolicyVersion, languages,
                    endpointHost, fetchedAt, rejectedCount, queryLimit, attribution, parsed,
                    SnapshotProperties.defaults().maxCentreDistanceMeters(), false);
        }
    }

    /**
     * @return the new snapshot's metadata
     * @throws SnapshotException {@code LOCKED} when another refresh of the destination is running, {@code REJECTED:...} when
     *     the answer fails {@link SnapshotRules} against the active snapshot, {@code OTHER_LOCATION_SAME_NAME} when the
     *     active snapshot of the key is of a centre farther than {@code sameLocationMeters} and replacing it was not asked
     */
    SnapshotMeta activate(Draft draft);

    /**
     * The activation of an import, whose fetch time is old: as {@link #activate}, but under the same lock an intact
     * snapshot fetched later is not replaced ({@code OLDER_THAN_ACTIVE}). A store without concurrent writers needs no
     * more than {@link #activate}, since the caller has already compared the times.
     */
    default SnapshotMeta activateIfNewer(Draft draft) {
        return activate(draft);
    }

    /** The last good snapshot that the active one replaced, or empty. Kept as a copy for manual recovery: nothing serves it. */
    Optional<SnapshotMeta> previous(String destinationKey);
}
