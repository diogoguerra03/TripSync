package com.tripsync.snapshot;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of destination snapshots ({@code tripsync.snapshots.*}). They only say how old a snapshot may be and how far its
 * centre may be from the one asked about; nothing here starts a refresh. Initial values: fresh for 30 days, served stale
 * until 180 days, then treated as missing.
 */
@ConfigurationProperties("tripsync.snapshots")
public record SnapshotProperties(Duration freshFor, Duration maxStale, Integer maxCentreDistanceMeters) {

    public static final Duration DEFAULT_FRESH = Duration.ofDays(30);
    public static final Duration DEFAULT_MAX_STALE = Duration.ofDays(180);

    public SnapshotProperties {
        freshFor = freshFor == null ? DEFAULT_FRESH : freshFor;
        maxStale = maxStale == null ? DEFAULT_MAX_STALE : maxStale;
        maxCentreDistanceMeters = maxCentreDistanceMeters == null ? 5_000 : maxCentreDistanceMeters;
        if (freshFor.isNegative() || freshFor.isZero() || maxStale.compareTo(freshFor) < 0
                || maxStale.compareTo(Duration.ofDays(3650)) > 0 || maxCentreDistanceMeters < 100
                || maxCentreDistanceMeters > 50_000) {
            throw new IllegalArgumentException("Invalid snapshot settings");
        }
    }

    public static SnapshotProperties defaults() {
        return new SnapshotProperties(null, null, null);
    }
}
