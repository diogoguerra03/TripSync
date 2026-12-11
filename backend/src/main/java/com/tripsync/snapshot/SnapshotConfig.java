package com.tripsync.snapshot;

import java.time.Clock;
import javax.sql.DataSource;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Wires the READ side of destination snapshots: the reader is given a read-only view ({@link SnapshotReads}); nothing here
 * writes, schedules or calls a provider. Without a database
 * (a context that has none) the reader finds no snapshot, so candidate retrieval works with the provider's places alone.
 */
@Configuration
@EnableConfigurationProperties(SnapshotProperties.class)
public class SnapshotConfig {

    @Bean
    LandmarkSnapshots landmarkSnapshots(ObjectProvider<DataSource> dataSource, SnapshotProperties properties) {
        DataSource source = dataSource.getIfAvailable();
        return source == null ? LandmarkSnapshots.NONE
                : new JdbcLandmarkSnapshots(new JdbcSnapshotStore(source), properties, Clock.systemUTC());
    }
}
