package com.tripsync.snapshot;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** What the application reads of a destination's snapshots: nothing that can change them. */
public interface SnapshotReads {

    Optional<SnapshotMeta> active(String destinationKey);

    /** The places of a snapshot, in QID order, at most {@code max}. */
    List<SnapshotPlace> places(UUID snapshotId, int max);

    /**
     * Whether the snapshot's stored rows still match its checksum. Rows that cannot even be read as places count as
     * damaged; a database failure is not damage and is thrown.
     */
    default boolean intact(SnapshotMeta meta) {
        try {
            return meta.matches(places(meta.id(), JdbcLandmarkSnapshots.MAX_PLACES));
        } catch (IllegalArgumentException | tools.jackson.core.JacksonException e) {
            return false;
        }
    }
}
