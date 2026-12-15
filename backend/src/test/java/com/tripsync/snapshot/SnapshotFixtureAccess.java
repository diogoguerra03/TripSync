package com.tripsync.snapshot;

import java.time.Instant;
import javax.sql.DataSource;

/** Lets the tests of other features store a synthetic snapshot in their test database. */
public final class SnapshotFixtureAccess {

    private SnapshotFixtureAccess() {
    }

    public static void activate(DataSource dataSource, String key, double latitude, double longitude, int places,
            Instant fetchedAt) {
        WikidataSnapshotParser.Parsed parsed = SnapshotFixtures.parsed(places);
        new JdbcSnapshotStore(dataSource).activate(new SnapshotStore.Draft(key, latitude, longitude, 8_000,
                WikidataClassPolicy.QUERY_VERSION, WikidataClassPolicy.VERSION, SnapshotFixtures.LANGUAGES,
                WikidataTransport.host(), fetchedAt, parsed.rejectedTotal(), SnapshotRefresh.QUERY_LIMIT,
                JdbcLandmarkSnapshots.ATTRIBUTION, parsed));
    }
}
